import { createHash } from 'node:crypto';
import { prisma } from '@cafe-project/database';
import { getScanConfig } from '../config/scan-config';
import {
    locked,
    load,
    saveMeta, saveScanItems,
    finalize,
    type Session
} from './purchase-scan-session';
import { runtimeEvent } from '../integrations/llm/demo-trace';

const sha = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

async function recoveryNotice(tx: Parameters<typeof saveMeta>[0], session: Session,
    outcome: 'COMPLETED' | 'PARTIAL' | 'FAILED', existingPrIds: string[]) {
    const saved = Object.values(session.completed);
    const attempt = session.reconcileAttempts ?? 0;
    const pending = saved.filter(s => !s.item.excluded && (!s.item.purchase || s.item.purchase.state === 'UNCONFIRMED'));
    const items = saved.map(s => ({ itemId: s.item.id, kind: s.item.kind, graphId: s.read?.graphId,
        state: s.item.purchase?.state, prId: s.item.purchase?.request?.purchaseRequestId }));
    const title = outcome === 'COMPLETED' ? 'Đã đối soát yêu cầu nhập sau gián đoạn' :
        outcome === 'PARTIAL' ? 'Đối soát được một phần yêu cầu nhập' : 'Không thể xác minh yêu cầu nhập';
    const description = `Đã tìm thấy ${existingPrIds.length} PR. Còn ${pending.length} mục chưa xác minh. ` +
        (outcome === 'COMPLETED' ? 'Không tạo lại PR.' : 'ADMIN cần kiểm tra trước khi quét lại.') +
        ' ' + existingPrIds.slice(0, 3).map(id => id.slice(0, 12)).join(', ');
    const id = 'recovery-' + sha([session.id, outcome]).slice(0, 24);
    await tx.agentLog.upsert({ where: { id }, update: {}, create: {
        id, action: 'AGENT_SCAN_RECOVERY', reference_type: 'PURCHASE_SCAN', reference_id: session.id,
        result: outcome, output: JSON.stringify({ scanSessionId: session.id, attempt, items, existingPrIds,
            createdPrIds: [], remaining: pending.map(s => s.item.id), notification: { title, description } })
    } });
}

export async function reconcileSessionWithBackend(sessionId: string): Promise<boolean> {
    const cfg = getScanConfig();
    return locked(async tx => {
        const current = await load(tx, sessionId);
        if (!current || !['AGGREGATING', 'UNCONFIRMED'].includes(current.phase)) return false;

        if ((current.leaseUntil ?? 0) > Date.now() ||
            (current.phase === 'UNCONFIRMED' && (current.reconcileAttempts ?? 0) >= cfg.reconcileMaxRetries)) return false;
        current.reconcileAttempts = (current.reconcileAttempts ?? 0) + 1;
        const savedEntries = Object.values(current.completed);
        const draftKeys: string[] = [];
        for (const saved of savedEntries) {
            if (!saved.read || saved.item.excluded) continue;
            draftKeys.push('agent-draft:' + sha([saved.read.graphId, saved.read.plan.itemType, saved.read.plan.itemId]));
            if (saved.read.auditId) draftKeys.push('audit:' + sha(saved.read.auditId));
            if (saved.read.plan.itemType === 'PRODUCT') {
                draftKeys.push('agent-prelim:' + sha([saved.read.graphId, 'PRODUCT', saved.read.plan.itemId]));
            }
        }

        const batchPrefix = 'agent-batch:' + sha([current.actorId, current.id]) + ':';
        const matchedRows = draftKeys.length
            ? await tx.purchaseRequest.findMany({
                where: { OR: [
                    { demandSourceKey: { in: draftKeys }, aiGenerated: true, requestedBy: null },
                    { demandSourceKey: { startsWith: batchPrefix }, requestedBy: current.actorId },
                    ...draftKeys.filter(key => key.startsWith('audit:')).map(key =>
                        ({ demandSourceKey: { startsWith: key + ':' }, requestedBy: current.actorId }))
                ] },
                include: { supplier: true, items: true }
            })
            : [];

        if (matchedRows.length > 0) {
            const byKey = new Map(matchedRows.filter(r => r.demandSourceKey).map(r => [r.demandSourceKey!, r]));
            const createdIds = new Set<string>();
            const items = savedEntries.map(saved => {
                const item = { ...saved.item };
                if (item.purchase?.state === 'CREATED' && item.purchase.request)
                    createdIds.add(item.purchase.request.purchaseRequestId);
                if (!saved.read || item.excluded || (item.purchase && item.purchase.state !== 'UNCONFIRMED')) return item;
                const stdKey = 'agent-draft:' + sha([saved.read.graphId, saved.read.plan.itemType, saved.read.plan.itemId]);
                const prelimKey = saved.read.plan.itemType === 'PRODUCT'
                    ? 'agent-prelim:' + sha([saved.read.graphId, 'PRODUCT', saved.read.plan.itemId])
                    : null;
                const matches = (line: { ingredientId: string | null; productId: string | null }) =>
                    (item.kind === 'INGREDIENT' ? line.ingredientId : line.productId) === item.id;
                const auditPrefix = saved.read.auditId ? 'audit:' + sha(saved.read.auditId) + ':' : undefined;
                const row = matchedRows.find(pr => (pr.demandSourceKey?.startsWith(batchPrefix) ||
                    auditPrefix && pr.demandSourceKey?.startsWith(auditPrefix)) && pr.items.some(matches))
                    ?? byKey.get(stdKey) ?? (prelimKey ? byKey.get(prelimKey) : undefined);
                const line = row?.items.find(matches) ?? (row?.items.length === 1 && !row.demandSourceKey?.startsWith(batchPrefix)
                    ? row.items[0] : undefined);
                if (!row || !line) return item;
                const isPrelim = Boolean(row.supplierHoldReason) || row.requestNumber.startsWith('AI-PRELIM-');
                createdIds.add(row.id);
                item.purchase = {
                    state: 'CREATED',
                    prType: isPrelim ? 'PR_CREATED_PRELIMINARY' : 'PR_CREATED_STANDARD',
                    supplierHoldReason: row.supplierHoldReason,
                    request: {
                        status: 'CREATED',
                        purchaseRequestId: row.id,
                        requestNumber: row.requestNumber,
                        requestStatus: row.status,
                        supplierId: row.supplierId ?? 'UNASSIGNED_SUPPLIER',
                        supplierName: row.supplier?.name ?? 'Chưa gán nhà cung cấp (cần ADMIN xác minh)',
                        quantity: line.quantity,
                        unitPrice: line.unitPrice ? line.unitPrice.toFixed(2) : '0.00',
                        message: 'Đã đối soát PR đã tạo trong hệ thống.'
                    }
                };
                return item;
            });

            if (items.some(item => !item.excluded && (!item.purchase || item.purchase.state === 'UNCONFIRMED'))) {
                // Only retry a known interrupted aggregation. A failed dispatch with
                // uncertain outcome stays in reconciliation and cannot authorize a retry.
                if (current.phase === 'AGGREGATING' && createdIds.size &&
                    current.reconcileAttempts < cfg.reconcileMaxRetries &&
                    items.every(item => item.purchase?.state !== 'UNCONFIRMED')) {
                    await saveScanItems(tx, current, items.filter(item => item.purchase?.state === 'CREATED'));
                    current.phase = 'QUEUED';
                    current.owner = undefined;
                    current.leaseUntil = undefined;
                    await saveMeta(tx, current);
                    return true;
                }
                current.phase = 'UNCONFIRMED';
                if (current.reconcileAttempts >= cfg.reconcileMaxRetries) {
                    savedEntries.forEach((saved, index) => { saved.item = items[index]!; });
                    await recoveryNotice(tx, current, createdIds.size ? 'PARTIAL' : 'FAILED', [...createdIds]);
                }
                current.warning = 'Chưa đủ bằng chứng đối soát toàn bộ yêu cầu nhập hàng.';
                await saveMeta(tx, current);
                return false;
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
                    purchaseRequestsCreated: createdIds.size,
                    purchaseBlocked: 0,
                    items
                }
            });
            await recoveryNotice(tx, current, 'COMPLETED', [...createdIds]);
            return true;
        }

        if (current.phase === 'AGGREGATING' && current.reconcileAttempts <= cfg.reconcileMaxRetries) {
            current.phase = 'QUEUED';
            current.owner = undefined;
            current.leaseUntil = undefined;
            await saveMeta(tx, current);
            runtimeEvent('RECOVERY', 'SCAN_REQUEUED', { sessionId, previous: 'AGGREGATING', existingPrIds: [] });
            return true;
        }

        if (current.phase === 'AGGREGATING') {
            await finalize(tx, current, 'UNCONFIRMED', undefined, 'Không thể xác minh yêu cầu nhập sau nhiều lần gián đoạn.');
        }
        if (current.reconcileAttempts >= cfg.reconcileMaxRetries) await recoveryNotice(tx, current, 'FAILED', []);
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
        await locked(async tx => {
            const current = await load(tx, session.id);
            if (!current || current.phase !== 'RUNNING' || (current.leaseUntil ?? 0) > Date.now()) return;
            current.phase = 'QUEUED';
            current.owner = undefined;
            current.leaseUntil = undefined;
            await saveMeta(tx, current);
            runtimeEvent('RECOVERY', 'SCAN_REQUEUED', { sessionId: current.id, previous: 'RUNNING', reason: 'LEASE_EXPIRED' });
        });
        return;
    }

    if (session.phase === 'AGGREGATING' || session.phase === 'UNCONFIRMED') {
        await reconcileSessionWithBackend(session.id);
    }
}
