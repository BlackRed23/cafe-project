import { prisma } from '@cafe-project/database';
import { AgentHttpError } from '../errors/http-error';
import {
    locked,
    load,
    saveMeta,
    saveItemOptimistic,
    getPurchaseScanStatus,
    scanTargetKey,
    isRunningPhase
} from './purchase-scan-session';
import { isTechnicalScanFailure } from './scan-error-classifier';

const ACTIVE_KEY = 'agent.scan.active';

export async function retryFailedScanItems(sessionId: string, actorId: string) {
    await locked(async tx => {
        const session = await load(tx, sessionId);
        if (!session) throw new AgentHttpError(404, 'Không tìm thấy phiên quét.');
        if (isRunningPhase(session.phase)) {
            throw new AgentHttpError(409, 'Phiên quét đang chạy; chưa thể thử lại.');
        }

        const failedKeys = Object.entries(session.completed)
            .filter(([, saved]) => isTechnicalScanFailure(saved.item))
            .map(([k]) => k);

        if (failedKeys.length === 0) {
            throw new AgentHttpError(409, 'Không có mặt hàng lỗi kỹ thuật nào cần thử lại.');
        }

        // Remove failed item rows so worker re-scans only those items
        for (const saved of Object.values(session.completed)) {
            if (isTechnicalScanFailure(saved.item)) {
                await tx.systemSetting.deleteMany({
                    where: { key: `agent.scan.${session.id}.item.${saved.item.kind}.${saved.item.id}` }
                });
            }
        }

        session.phase = 'QUEUED';
        session.finishedAt = undefined;
        session.owner = undefined;
        session.leaseUntil = undefined;
        session.result = undefined;
        session.warning = undefined;
        await saveMeta(tx, session);
        await tx.systemSetting.upsert({
            where: { key: ACTIVE_KEY },
            create: { key: ACTIVE_KEY, value: session.id },
            update: { value: session.id }
        });

        await tx.agentLog.create({
            data: {
                action: 'AGENT_SCAN_RETRY_FAILED_ITEMS',
                result: 'SUCCESS',
                createdBy: actorId,
                triggered_at: new Date(),
                reference_type: 'AgentScan',
                reference_id: session.id,
                input: JSON.stringify({ actorId, sessionId: session.id, retriedKeys: failedKeys }),
                reasoning: `ADMIN yêu cầu thử lại ${failedKeys.length} mặt hàng lỗi kỹ thuật.`
            }
        });
    });
    return getPurchaseScanStatus(sessionId);
}

export async function excludeFailedScanItems(sessionId: string, actorId: string) {
    await locked(async tx => {
        const session = await load(tx, sessionId);
        if (!session) throw new AgentHttpError(404, 'Không tìm thấy phiên quét.');
        if (isRunningPhase(session.phase)) {
            throw new AgentHttpError(409, 'Phiên quét đang chạy; chưa thể loại mặt hàng.');
        }

        const excludedItems: Array<{ kind: string; id: string; name: string; reasonCode?: string }> = [];
        for (const saved of Object.values(session.completed)) {
            if (isTechnicalScanFailure(saved.item)) {
                const updated = {
                    ...saved.item,
                    excluded: true,
                    reason: 'Đã được ADMIN loại khỏi phiên tổng hợp.'
                };
                excludedItems.push({
                    kind: updated.kind,
                    id: updated.id,
                    name: updated.name,
                    reasonCode: updated.reasonCode
                });
                await saveItemOptimistic(session.id, updated);
                session.completed[scanTargetKey(updated)] = { ...saved, item: updated };
            }
        }

        if (excludedItems.length === 0) {
            throw new AgentHttpError(409, 'Không có mặt hàng lỗi kỹ thuật nào để loại.');
        }

        // Audit who, when, and which items were excluded
        await prisma.agentLog.create({
            data: {
                action: 'AGENT_SCAN_EXCLUDE_FAILED_ITEMS',
                result: 'SUCCESS',
                createdBy: actorId,
                triggered_at: new Date(),
                reference_type: 'AgentScan',
                reference_id: session.id,
                input: JSON.stringify({
                    actorId,
                    excludedAt: new Date().toISOString(),
                    sessionId: session.id,
                    excludedItems
                }),
                output: JSON.stringify({ excludedCount: excludedItems.length }),
                reasoning: `ADMIN (${actorId}) đã loại ${excludedItems.length} mặt hàng lỗi kỹ thuật để tổng hợp phần còn lại.`
            }
        });

        session.phase = 'QUEUED';
        session.finishedAt = undefined;
        session.owner = undefined;
        session.leaseUntil = undefined;
        session.result = undefined;
        session.warning = undefined;
        await saveMeta(tx, session);
        await tx.systemSetting.upsert({
            where: { key: ACTIVE_KEY },
            create: { key: ACTIVE_KEY, value: session.id },
            update: { value: session.id }
        });
    });
    return getPurchaseScanStatus(sessionId);
}
