import { requireAgentUser, requireInternalSecret } from '../internal-auth';
import { prisma, Prisma } from '@cafe-project/database';
import { ACTIVE_PURCHASE_REQUEST_MESSAGE, agentRepository, type AgentInventoryRecord, type AgentIngredientRecord } from '../repositories/agent.repository';
import { recommendationService } from '../workflows/planning/recommendation-service';
import { sanitizePublicAgentLog } from './security/agent-log-redaction';
import { AgentHttpError } from '../errors/http-error';
import { logger } from '../utils/logger';
import { fixAgentLogDisplayOutput, fixVietnameseMojibakeText } from '../utils/textEncoding';
import { calculateReorderPoint, DELAY_BUFFER_DAYS, SAFETY_BUFFER_DAYS } from '../utils/inventory.utils';
import { replenishmentPlan } from '../workflows/planning/replenishment';
import { pendingPurchaseReason } from '../workflows/orchestration/pending-purchase-graph';
import { enqueuePurchaseScan, getPurchaseScanStatus, scanTargetKey,
    acquireSyncScanLock, renewSyncScanLock, releaseSyncScanLock, type ScanTarget,
    type PurchaseScanItem, type PurchaseScanRequest, type ScanExecution } from './purchase-scan-session';
import { getScanConfig } from '../config/scan-config';
import { isTechnicalScanFailure } from './scan-error-classifier';
import { tryReuseCachedAnalysis, saveCachedItemAnalysis } from './scan-item-cache';
import { clearSessionRetryBudget } from '../integrations/llm/provider-gate';

export type ScanInventoryScope = 'ALL' | 'PRODUCT' | 'INGREDIENT';

export type ScanInventoryInput = {
    inventoryObservationOnly?: true;
    createPendingPurchaseRequests?: true;
    productIds?: string[];
    ingredientIds?: string[];
    scope?: ScanInventoryScope;
    scanBatch?: boolean;
    triggerType?: string;
    sourceType?: string;
    sourceId?: string;
    note?: string;
};

export type RecommendReorderInput = {
    productIds?: string[];
    ingredientIds?: string[];
    scope?: ScanInventoryScope;
    force?: boolean;
};

export type AgentLogStatus = 'SUCCESS' | 'SKIPPED' | 'FAILED' | 'RUNNING';

type ReorderPlanningPeriod = 'WEEKLY' | 'MONTHLY' | 'CUSTOM';

export type AgentLogQuery = {
    logId?: unknown;
    page?: unknown;
    limit?: unknown;
    status?: unknown;
    action?: unknown;
    triggerType?: unknown;
    productId?: unknown;
    ingredientId?: unknown;
    itemType?: unknown;
    groupByScan?: unknown;
    scanSessionId?: unknown;
};

const isSupplierActive = (supplier: { status?: string | null; deletedAt?: Date | null } | null | undefined): boolean =>
    Boolean(supplier && supplier.status !== 'INACTIVE' && !supplier.deletedAt);

const parseBooleanSetting = (value: string | null, defaultValue: boolean): boolean => {
    if (value === null) return defaultValue;
    return value.trim().toLowerCase() !== 'false';
};

const parsePositiveIntSetting = (value: string | null): number | null => {
    if (value === null) return null;
    const parsed = Number.parseInt(value, 10);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
};

const parseReorderPlanningPeriod = (value: string | null): ReorderPlanningPeriod => {
    if (value === 'MONTHLY' || value === 'CUSTOM') return value;
    return 'WEEKLY';
};

const planningDaysForPeriod = (period: ReorderPlanningPeriod, customDays: number | null): number => {
    if (period === 'MONTHLY') return 30;
    if (period === 'CUSTOM') return customDays && customDays > 0 ? customDays : 14;
    return 7;
};

const planningPeriodText = (period: ReorderPlanningPeriod): string => {
    if (period === 'MONTHLY') return 'chu ky nhap hang hang thang';
    if (period === 'CUSTOM') return 'chu ky nhap hang tuy chinh';
    return 'chu ky nhap hang hang tuan';
};

type LogFields = Record<string, unknown>;
type AgentLogRecord = Awaited<ReturnType<typeof agentRepository.findLogs>>[number];

const logFields = (value: unknown): LogFields | undefined =>
    value && typeof value === 'object' ? value as LogFields : undefined;

const safeJsonParse = (value?: string | null): unknown => {
    if (!value) return null;
    try {
        return JSON.parse(value);
    } catch {
        return null;
    }
};

const asString = (value: unknown): string | undefined =>
    typeof value === 'string' && value.trim() ? value.trim() : undefined;

const bulkSessionPattern = /^scan_[0-9]+_[a-z0-9]+$/;
const childSessionPattern = /^(scan_[0-9]+_[a-z0-9]+)_[0-9]+(?:_retry1)?$/;
const graphIdPattern = /^[a-f0-9]{64}$/;
/** Collapse only graph audits explicitly referenced by their completed bulk
 * scan summary. Unmatched, standalone or uncertain audits remain visible.
 * Apply before pagination; never delete or alter audit rows. */
function groupBulkScanLogs(logs: AgentLogRecord[]): AgentLogRecord[] {
    const sessions = new Map<string, Set<string>>();
    for (const log of logs) {
        if (log.action !== 'SCAN_INVENTORY_SESSION' || !log.createdBy) continue;
        const output = logFields(safeJsonParse(log.output));
        const session = asString(output?.scanSessionId);
        if (!session || !bulkSessionPattern.test(session) || !Array.isArray(output?.items) ||
            !['INGREDIENT', 'PRODUCT', 'ALL'].includes(String(output.scope)) ||
            output.total !== output.items.length || !['SUCCESS', 'FAILED'].includes(log.result ?? '')) continue;
        const ids = new Set<string>();
        for (const item of output.items) {
            const value = logFields(item);
            for (const graph of [value?.graphId, value?.previousGraphId]) {
                if (typeof graph === 'string' && graphIdPattern.test(graph)) ids.add(graph);
            }
        }
        const key = log.createdBy + ':' + session;
        if (sessions.has(key)) {
            // Ambiguous parent identity: fail open for display, not grouping.
            sessions.set(key, new Set());
        } else sessions.set(key, ids);
    }
    return logs.filter(log => {
        if (!log.action.startsWith('AGENT_LANGGRAPH_') || !log.createdBy || !log.reference_id ||
            log.reference_type !== 'AgentGraphReadOnly') return true;
        const output = logFields(safeJsonParse(log.output));
        const parent = childSessionPattern.exec(asString(output?.scanSessionId) ?? '')?.[1];
        return !parent || output?.graphId !== log.reference_id ||
            !sessions.get(log.createdBy + ':' + parent)?.has(log.reference_id);
    });
}

const normalizePage = (value: unknown): number => {
    const parsed = Number.parseInt(String(value ?? ''), 10);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : 1;
};

const normalizeLimit = (value: unknown): number => {
    const parsed = Number.parseInt(String(value ?? ''), 10);
    if (!Number.isInteger(parsed) || parsed <= 0) return 20;
    return Math.min(parsed, 100);
};

const statusFromResult = (result?: string | null, errorMessage?: string | null): AgentLogStatus => {
    if (errorMessage) return 'FAILED';

    const normalized = (result || '').toUpperCase();
    if (['FAILED', 'ERROR', 'SERVER_ERROR', 'DATABASE_ERROR', 'SMTP_ERROR', 'INVALID_DATA'].includes(normalized)) return 'FAILED';
    if (normalized === 'RUNNING') return 'RUNNING';
    if (['SKIPPED', 'SKIPPED_DUPLICATE', 'SKIPPED_DISABLED', 'NO_SUPPLIER', 'ACTIVE_PR_EXISTS', 'AI_DISABLED', 'ABOVE_THRESHOLD', 'STOCK_OK'].includes(normalized)) {
        return 'SKIPPED';
    }
    return 'SUCCESS';
};

const reasonFromLog = (action?: string | null, result?: string | null, input?: LogFields, output?: LogFields): string | undefined => {
    const outputReason = asString(output?.reason);
    if (outputReason) return outputReason;
    const inputReason = asString(input?.reason);
    if (inputReason) return inputReason;
    const normalizedResult = (result || '').toUpperCase();
    if (normalizedResult === 'SKIPPED_DUPLICATE') return 'ACTIVE_PR_EXISTS';
    if (normalizedResult === 'SKIPPED_DISABLED') return 'AI_DISABLED';
    if (normalizedResult === 'NO_SUPPLIER') return 'NO_SUPPLIER';
    if (normalizedResult) return normalizedResult;
    return asString(action);
};

const messageFromLog = (action?: string | null, result?: string | null, reason?: string, errorMessage?: string | null, output?: LogFields): string => {
    const outputMessage = asString(output?.message);
    if (outputMessage) return outputMessage;

    const normalizedAction = (action || '').toUpperCase();
    const normalizedResult = (result || '').toUpperCase();
    const normalizedReason = (reason || '').toUpperCase();

    if (normalizedAction === 'AGENT_PENDING_PR_HELD')
        return pendingPurchaseReason(normalizedReason);
    if (normalizedAction === 'AGENT_PENDING_PR_CREATED' && normalizedResult === 'SUCCESS') {
        const isPreliminary = output?.prType === 'PR_CREATED_PRELIMINARY' || output?.prMode === 'PRELIMINARY';
        return isPreliminary
            ? 'AI Agent đã tạo yêu cầu nhập hàng sơ bộ chờ ADMIN xác minh và duyệt.'
            : 'AI Agent đã tạo yêu cầu nhập hàng chờ ADMIN duyệt.';
    }
    if (normalizedReason === 'AGENT_SERVICE_TIMEOUT') return 'AI Agent chưa phản hồi trong thời gian cho phép. Hãy kiểm tra nhật ký trước khi quét lại.';
    if (normalizedReason === 'AGENT_SERVICE_UNAVAILABLE') return 'Hiện chưa kết nối được với AI Agent. Chưa xác nhận được kết quả xử lý.';
    if (normalizedAction.startsWith('AGENT_LANGGRAPH_')) {
        if (normalizedReason === 'PROVIDER_REQUEST_FAILED') return 'Yêu cầu đến dịch vụ AI thất bại. Chưa phân tích tồn kho hoặc lập yêu cầu nhập hàng.';
        if (normalizedReason === 'PROVIDER_TIMEOUT') return 'Dịch vụ AI phản hồi quá chậm. Phân tích chưa hoàn thành.';
        if (normalizedReason === 'PROVIDER_UNAVAILABLE') return 'Dịch vụ mô hình AI tạm thời không khả dụng. Chưa thể xác nhận việc lựa chọn và sử dụng công cụ.';
        if (normalizedReason === 'D4_CONTEXT_UNVERIFIED') return 'Chưa đủ căn cứ nghiệp vụ để tiếp tục phân tích. Cần kiểm tra dữ liệu nguồn.';
        if (normalizedReason === 'INVALID_INVENTORY_SCOPE') return 'Phạm vi nguyên liệu cần phân tích chưa hợp lệ.';
        if (normalizedResult === 'SUCCESS') return 'AI Agent đã ghi nhận kết quả phân tích. Xem bằng chứng của phiên thực thi.';
        return 'AI Agent đã tạm dừng tại bước cần kiểm tra thêm. Chưa xác nhận được kết quả nghiệp vụ.';
    }
    if (normalizedAction === 'SCAN_INVENTORY_SESSION') {
        const blockedCount = output?.purchaseBlocked;
        if (typeof blockedCount === 'number' && blockedCount > 0 &&
            typeof output?.verified === 'number' && typeof output?.total === 'number') {
            return `Đã kiểm tra ${output.verified}/${output.total} mặt hàng. ${blockedCount} mặt hàng chưa hoàn tất lập yêu cầu nhập. Đã tạo ${Number(output.createdPurchaseRequestCount ?? 0)} yêu cầu.`;
        }
        if (normalizedResult === 'SUCCESS') return 'AI Agent đã quét xong tồn kho.';
        if (normalizedResult === 'FAILED') return 'AI Agent quét tồn kho thất bại.';
        if (normalizedResult === 'SKIPPED') return 'Phiên kiểm tra đã dừng, cần xem nhật ký để biết nguyên nhân.';
        return 'AI Agent đang quét tồn kho.';
    }
    if (normalizedResult === 'CREATED_PURCHASE_REQUEST') {
        const sName = asString(output?.supplierName);
        return sName ? `Tồn kho dưới ngưỡng, đã tạo yêu cầu nhập hàng từ nhà cung cấp ${sName}.` : 'Tồn kho dưới ngưỡng, đã tạo yêu cầu nhập hàng từ nhà cung cấp.';
    }
    if (normalizedResult === 'NO_SUPPLIER' || normalizedReason === 'NO_SUPPLIER' || normalizedReason === 'NO_SUPPLIERS_MAPPED') {
        return 'Sản phẩm tồn kho thấp nhưng chưa có nhà cung cấp hợp lệ.';
    }
    if (normalizedReason === 'SUPPLIERS_INACTIVE' || normalizedReason === 'SUPPLIER_INACTIVE') {
        return 'Nhà cung cấp không hoạt động';
    }
    if (normalizedReason === 'PRODUCT_PENDING_DELETE') {
        return 'Sản phẩm đang chờ xoá nên Agent không tạo yêu cầu nhập hàng.';
    }
    if (normalizedResult === 'SKIPPED_DUPLICATE' || normalizedReason === 'ACTIVE_PR_EXISTS') {
        return 'Sản phẩm đã có yêu cầu nhập hàng đang chờ xử lý.';
    }
    if (normalizedResult === 'SKIPPED_DISABLED' || normalizedReason === 'AI_DISABLED') {
        return 'AI Agent đang tắt nên không thực hiện phân tích tồn kho.';
    }
    if (normalizedReason === 'ABOVE_THRESHOLD' || normalizedReason === 'STOCK_OK') {
        return 'Tồn kho vẫn an toàn, chưa cần tạo yêu cầu nhập hàng.';
    }
    if (normalizedReason === 'AGENT_LOGIC_ERROR' || normalizedResult === 'FAILED' || normalizedReason === 'SERVER_ERROR') {
        return 'AI Agent gặp lỗi khi kiểm tra tồn kho.';
    }
    if (errorMessage && (normalizedAction === 'SEND_SUPPLIER_EMAIL' || normalizedResult === 'FAILED')) {
        return normalizedAction === 'SEND_SUPPLIER_EMAIL' ? 'Gửi email nhà cung cấp thất bại.' : 'Agent xử lý thất bại.';
    }
    if (normalizedReason === 'AGENT_LOGIC_ERROR') return 'AI Agent gặp lỗi nội bộ khi kiểm tra tồn kho.';
    if (normalizedReason === 'DATABASE_ERROR') return 'AI Agent không thể đọc dữ liệu tồn kho từ hệ thống.';
    if (normalizedReason === 'AGENT_CONFIG_ERROR') return 'AI Agent thiếu cấu hình cần thiết để xử lý.';
    if (normalizedReason === 'AGENT_IMPORT_ERROR') return 'Backend không thể nạp module AI Agent.';
    if (normalizedResult === 'CREATED_PURCHASE_REQUEST') {
        const sName = asString(output?.supplierName);
        return sName ? `Tồn kho dưới ngưỡng, đã tạo yêu cầu nhập hàng từ nhà cung cấp ${sName}.` : 'Tồn kho dưới ngưỡng, đã tạo yêu cầu nhập hàng từ nhà cung cấp.';
    }
    if (normalizedResult === 'RECOMMENDED') return 'AI Agent đã tạo khuyến nghị nhập hàng.';
    if (normalizedResult === 'CONVERTED_TO_PR') return 'Khuyến nghị đã được chuyển thành yêu cầu nhập hàng.';
    if (normalizedResult === 'SKIPPED_DUPLICATE' || normalizedReason === 'ACTIVE_PR_EXISTS') return 'Sản phẩm đã có yêu cầu nhập hàng chờ bạn xác nhận, nên AI Agent không tạo thêm.';
    if (normalizedResult === 'NO_SUPPLIER' || normalizedReason === 'NO_SUPPLIER' || normalizedReason === 'NO_SUPPLIERS_MAPPED') return 'Sản phẩm tồn kho thấp nhưng chưa có nhà cung cấp hợp lệ.';
    if (normalizedReason === 'SUPPLIERS_INACTIVE' || normalizedReason === 'SUPPLIER_INACTIVE') return 'Nhà cung cấp không hoạt động';
    if (normalizedReason === 'PRODUCT_PENDING_DELETE') return 'Sản phẩm đang chờ xoá nên Agent không tạo yêu cầu nhập hàng.';
    if (normalizedResult === 'SKIPPED_DISABLED' || normalizedReason === 'AI_DISABLED') return 'AI Agent đang bị tắt trong cấu hình hệ thống.';
    if (normalizedReason === 'ABOVE_THRESHOLD' || normalizedReason === 'STOCK_OK') return 'Tồn kho vẫn đang ở mức an toàn nên Agent không tạo yêu cầu nhập hàng.';
    if (normalizedResult === 'SKIPPED') return 'Tác vụ chưa được thực hiện đầy đủ. Cần đối chiếu lý do trong nhật ký.';
    if (normalizedAction === 'SEND_SUPPLIER_EMAIL' && normalizedResult === 'SUCCESS') return 'Email đặt hàng đã được gửi cho nhà cung cấp.';
    if (normalizedAction === 'SEND_SUPPLIER_EMAIL' && normalizedResult === 'FAILED') return 'Gửi email nhà cung cấp thất bại.';
    return 'Agent đã ghi nhận một sự kiện xử lý.';
};

const derivePurchaseRequestId = (log: AgentLogRecord, output?: LogFields): string | undefined => {
    const fromOutput = asString(output?.purchaseRequestId);
    if (fromOutput) return fromOutput;
    const referenceType = (log.reference_type || '').toLowerCase();
    if (referenceType === 'purchaserequest' || referenceType === 'purchase_request') return asString(log.reference_id);
    return undefined;
};

const getAgentSettings = async () => {
    const [enabled, slogan, promptPrefix, defaultMinThreshold, reorderPlanningPeriod, reorderPlanningCustomDays, storeName] = await Promise.all([
        agentRepository.getSettingValue('ai.enabled'),
        agentRepository.getSettingValue('ai.slogan'),
        agentRepository.getSettingValue('ai.promptPrefix'),
        agentRepository.getSettingValue('inventory.defaultMinThreshold'),
        agentRepository.getSettingValue('inventory.reorderPlanningPeriod'),
        agentRepository.getSettingValue('inventory.reorderPlanningCustomDays'),
        agentRepository.getSettingValue('store.name')
    ]);
    const planningPeriod = parseReorderPlanningPeriod(reorderPlanningPeriod);
    const customDays = parsePositiveIntSetting(reorderPlanningCustomDays);

    return {
        enabled: parseBooleanSetting(enabled, true),
        slogan,
        promptPrefix,
        storeName: storeName || 'Cafe Admin',
        defaultMinThreshold: parsePositiveIntSetting(defaultMinThreshold),
        reorderPlanningPeriod: planningPeriod,
        reorderPlanningDays: planningDaysForPeriod(planningPeriod, customDays)
    };
};

const toLogDto = (log: AgentLogRecord) => {
    const input = logFields(safeJsonParse(log.input));
    const output = logFields(fixAgentLogDisplayOutput(safeJsonParse(log.output)));
    const result = log.result || '';
    const graphAudit = log.action.startsWith('AGENT_LANGGRAPH_');
    const observationVerified = graphAudit && output?.inventoryObservationOnly === true &&
        output.readOnly === true && output.checkpointDurable === true &&
        output.status === 'SUCCEEDED' && output.approvalOrPurchaseAttempted === false &&
        result === 'SUCCESS' && !log.fallback_used && !log.error_message &&
        Array.isArray(output.trace) && output.trace.some(event => {
            const step = logFields(event);
            return step?.status === 'INVENTORY_OBSERVATION_VERIFIED' &&
                ['inventory_observation', 'product_analysis'].includes(String(step.node));
        });
    const reason = observationVerified ? 'INVENTORY_OBSERVATION_VERIFIED' :
        reasonFromLog(log.action, result, input, output);
    const status = statusFromResult(result, log.error_message);
    const purchaseRequestId = derivePurchaseRequestId(log, output);
    const scopedId = (value: unknown) => Array.isArray(value) && value.length === 1 ? asString(value[0]) : undefined;
    const ingredientId = asString(output?.ingredientId) || asString(input?.ingredientId) ||
        (graphAudit ? scopedId(output?.ingredientIds) || scopedId(input?.ingredientIds) : undefined);
    const productId = asString(output?.productId) || asString(input?.productId) ||
        (graphAudit ? scopedId(output?.productIds) || scopedId(input?.productIds) : undefined) || ingredientId;
    const ingredientName = asString(output?.ingredientName) || asString(input?.ingredientName) ||
        (asString(output?.itemType) === 'INGREDIENT' ? asString(output?.itemName) : undefined);
    const productName = asString(output?.productName) || asString(input?.productName) ||
        asString(output?.itemName) || ingredientName;
    const purchaseRequestCode = asString(output?.requestNumber) || asString(output?.purchaseRequestCode);
    const itemType = asString(output?.itemType) || asString(input?.itemType) ||
        (ingredientId || output?.scope === 'INGREDIENT' || String(log.action || '').includes('INGREDIENT') ? 'INGREDIENT' : 'PRODUCT');
    const baseUnit = asString(output?.baseUnit) || asString(input?.baseUnit) || asString(output?.unit) || asString(input?.unit);
    const scanSessionId = asString(output?.scanSessionId) || asString(input?.scanSessionId);

    const sourceId = asString(output?.sourceId) || asString(input?.sourceId);
    const sourceType = asString(output?.sourceType) || asString(input?.sourceType);
    // Historical quantities are taken only from the matching saved observation.
    // Never substitute present-day stock for a past audit.
    let observationMessage: string | undefined;
    if (observationVerified && output) {
        const values = ingredientId ? output.perception : output.productEvidence;
        const evidence = Array.isArray(values) && values.length === 1 ? logFields(values[0]) : undefined;
        const itemMatches = evidence && (ingredientId ? evidence.ingredientId === ingredientId :
            Boolean(productId) && evidence.productId === productId);
        if (itemMatches && evidence) {
            const numeric = (value: unknown) => typeof value === 'number' ||
                typeof value === 'string' && /^\d+(\.\d+)?$/.test(value) ? Number(value) : NaN;
            const available = numeric(ingredientId ? evidence.availableQuantity : evidence.usable);
            const threshold = numeric(ingredientId ? evidence.thresholdQuantity : evidence.minThreshold);
            const unit = asString(ingredientId ? evidence.baseUnit : evidence.unit);
            if (Number.isFinite(available) && Number.isFinite(threshold) && available >= 0 &&
                threshold >= 0 && unit && unit.length <= 20) {
                const format = (n: number) => n.toLocaleString('vi-VN', { maximumFractionDigits: 6 });
                const state = available === 0 ? 'Hết tồn khả dụng' : available < threshold ?
                    'Dưới ngưỡng tồn' : available === threshold ? 'Bằng ngưỡng tồn' : 'Trên ngưỡng tồn';
                observationMessage = `${state}: ${format(available)}/${format(threshold)} ${unit}. Chưa thực hiện tạo yêu cầu nhập trong bước phân tích này.`;
            }
        }
    }

    return sanitizePublicAgentLog({
        id: log.id,
        action: log.action,
        status,
        result,
        reason,
        message: fixVietnameseMojibakeText(observationMessage || messageFromLog(log.action, result, reason, log.error_message, output)),
        triggerType: asString(input?.triggerType) || asString(output?.triggerType),
        scanSessionId,
        itemType,
        ingredientId,
        ingredientName,
        baseUnit,
        productId,
        productName,
        inventoryId: asString(input?.inventoryId) || asString(output?.inventoryId),
        purchaseRequestId,
        purchaseRequestCode,
        referenceType: log.reference_type,
        referenceId: log.reference_id,
        sourceId,
        sourceType,
        input,
        output,
        reasoning: fixVietnameseMojibakeText(log.reasoning),
        errorMessage: fixVietnameseMojibakeText(log.error_message),
        fallbackUsed: log.fallback_used,
        createdBy: log.creator ? { id: log.creator.id, name: log.creator.name, email: log.creator.email } : log.createdBy || null,
        createdAt: log.triggered_at,
        fallback_used: log.fallback_used,
        error_message: log.error_message,
        reference_type: log.reference_type,
        reference_id: log.reference_id
    });
};

const ingredientReasoningText = (params: {
    ingredient: AgentIngredientRecord;
    currentQty: number;
    reservedQty: number;
    availableStock: number;
    minThreshold: number;
    averageDailyConsumption: number;
    planningPeriod: ReorderPlanningPeriod;
    planningDays: number;
    leadTimeDays: number;
    bufferDays: number;
    usedByProducts: string[];
    nearestExpiryBatch?: { batchCode: string; expirationDate: Date | null } | null;
    supplierName: string;
    purchaseUnit: string;
    conversionQuantity: number;
    neededPacks: number;
    recommendedBaseQty: number;
}): string => {
    const unit = params.ingredient.baseUnit || 'g';
    const recipeText = params.usedByProducts.length > 0
        ? `Nguyên liệu này đang phục vụ công thức các món: ${params.usedByProducts.join(', ')}.`
        : 'Nguyên liệu đang phục vụ pha chế tại quầy.';
    const batchText = params.nearestExpiryBatch?.expirationDate
        ? `Lô gần hết hạn nhất (${params.nearestExpiryBatch.batchCode}) có hạn dùng ${new Date(params.nearestExpiryBatch.expirationDate).toISOString().split('T')[0]}.`
        : 'Hiện chưa có lô nguyên liệu còn hạn.';
    const packText = params.conversionQuantity > 1
        ? `${params.neededPacks} ${params.purchaseUnit} (1 ${params.purchaseUnit} = ${params.conversionQuantity} ${unit}, tương đương ${params.recommendedBaseQty} ${unit})`
        : `${params.recommendedBaseQty} ${unit}`;

    return `Nguyên liệu "${params.ingredient.name}" (${params.ingredient.sku}) hiện có tồn thực tế ${params.currentQty} ${unit}, đang giữ chỗ ${params.reservedQty} ${unit}, khả dụng còn ${params.availableStock} ${unit} (ngưỡng tối thiểu ${params.minThreshold} ${unit}).

${recipeText} ${batchText}

Tốc độ tiêu hao trung bình 30 ngày qua: ${params.averageDailyConsumption.toFixed(2)} ${unit}/ngày. Theo ${planningPeriodText(params.planningPeriod)} (${params.planningDays} ngày, thời gian giao hàng ${params.leadTimeDays} ngày, dự phòng ${params.bufferDays} ngày), hệ thống đề xuất đặt ${packText} từ nhà cung cấp ${params.supplierName}.`;
};

const reasoningText = (inventory: AgentInventoryRecord, minThreshold: number, recommendedQty: number, supplierName?: string): string =>
    `Sản phẩm ${inventory.product.name} hiện còn ${inventory.quantity} ${inventory.unit}, thấp hơn hoặc bằng ngưỡng tối thiểu ${minThreshold} ${inventory.unit}.

Nhà cung cấp ${supplierName ?? 'không xác định'} được chọn vì có giá nhập phù hợp nhất trong dữ liệu hiện có.`;

const planningReasoningText = (
    inventory: AgentInventoryRecord,
    minThreshold: number,
    recommendedQty: number,
    planningPeriod: ReorderPlanningPeriod,
    planningDays: number,
    leadTimeDays: number,
    bufferDays: number,
    averageDailySales: number,
    supplierName?: string
): string => {
    const base = reasoningText(inventory, minThreshold, recommendedQty, supplierName);
    return `He thong dang tinh de xuat theo ${planningPeriodText(planningPeriod)}.

San pham ${inventory.product.name} hien can bo sung de dap ung nhu cau ban trong ${planningDays} ngay tiep theo, co tinh them thoi gian nhap hang ${leadTimeDays} ngay va muc du phong an toan ${bufferDays} ngay.

Toc do ban trung binh moi ngay dung lam du lieu nen: ${averageDailySales.toFixed(2)} ${inventory.unit}/ngay.

So luong de xuat: ${recommendedQty} ${inventory.unit}.

${base}`;
};

const withOptionalText = (base: string, optionalParts: Array<string | null>): string => {
    const prefix = optionalParts.map((part) => part?.trim()).filter(Boolean);
    return [...prefix, base].join('\n');
};

type AgentNotification = {
    type: 'success' | 'info' | 'warning' | 'error';
    title: string;
    description: string;
    actionLabel?: string;
    actionUrl?: string;
};

const notificationForDuplicatePurchaseRequest = (productName: string, purchaseRequestId?: string): AgentNotification => ({
    type: 'info',
    title: 'Đã có yêu cầu nhập hàng chờ bạn xác nhận',
    description: `Sản phẩm "${productName}" đã có yêu cầu nhập hàng đang chờ xử lý, nên AI Agent không tạo thêm yêu cầu mới.`,
    actionLabel: 'Xem yêu cầu nhập hàng',
    actionUrl: purchaseRequestId ? `/admin/purchase-requests/${purchaseRequestId}` : '/admin/purchase-requests'
});

const notificationForNoSupplier = (productName: string): AgentNotification => ({
    type: 'warning',
    title: 'Thiếu nhà cung cấp',
    description: `Sản phẩm "${productName}" chưa có nhà cung cấp phù hợp, nên AI Agent không thể tạo yêu cầu nhập hàng.`,
    actionLabel: 'Kiểm tra nhà cung cấp',
    actionUrl: '/admin/suppliers'
});

const notificationForInactiveSupplier = (productName: string): AgentNotification => ({
    type: 'warning',
    title: 'Nhà cung cấp không hoạt động',
    description: `Sản phẩm "${productName}" có nhà cung cấp nhưng nhà cung cấp đang ngưng hoạt động.`,
    actionLabel: 'Kiểm tra nhà cung cấp',
    actionUrl: '/admin/suppliers'
});

const notificationForAiDisabled = (): AgentNotification => ({
    type: 'info',
    title: 'AI Agent đang tắt',
    description: 'Hệ thống đã phát hiện biến động tồn kho nhưng AI Agent đang bị tắt trong cấu hình.',
    actionLabel: 'Mở cài đặt',
    actionUrl: '/admin/settings'
});

const notificationForAgentFailed = (): AgentNotification => ({
    type: 'error',
    title: 'AI Agent service không khả dụng',
    description: `Không kết nối được AI Agent service. Vui lòng kiểm tra tiến trình apps/agent.`,
    actionLabel: 'Xem nhật ký Agent',
    actionUrl: '/admin/agent-logs'
});



let lastManualScanAt: number = 0;
const MANUAL_SCAN_COOLDOWN_MS = 60 * 1000;
// Provider retries are handled centrally in integrations/llm/provider-gate.ts
const inventoryScanFailureText = (code: string): string => {
    switch (code) {
        case 'PROVIDER_TIMEOUT': return 'Mô hình AI không phản hồi trong thời gian cho phép. Chưa xác minh được mặt hàng.';
        case 'PROVIDER_UNAVAILABLE': return 'Dịch vụ mô hình AI tạm thời không khả dụng.';
        case 'INVENTORY_LLM_UNAVAILABLE': return 'Chưa có cấu hình lựa chọn công cụ AI hợp lệ.';
        case 'INVENTORY_LLM_SELECTION_UNVERIFIED':
        case 'LLM_READ_SELECTION_DENIED':
        case 'LLM_INVALID_RESPONSE': return 'Lựa chọn công cụ hoặc tham số từ mô hình AI chưa hợp lệ.';
        case 'STALE_CONTEXT': return 'Dữ liệu tồn kho đã thay đổi trong lúc phân tích. Cần quét lại.';
        case 'FORBIDDEN': return 'Không đủ quyền đọc dữ liệu tồn kho.';
        case 'NOT_FOUND': return 'Không tìm thấy mặt hàng trong kho.';
        case 'INVALID_BASE_UNIT': return 'Đơn vị chuẩn chưa được hỗ trợ. Cần xác minh quy đổi về g, ml hoặc cái.';
        case 'ANOMALOUS_INVENTORY':
        case 'INVENTORY_EVIDENCE_UNVERIFIED':
        case 'INVALID_OUTPUT': return 'Dữ liệu tồn kho hoặc lô hàng chưa khớp điều kiện xác minh.';
        case 'BACKEND_FAILURE': return 'Không đọc được dữ liệu từ Backend.';
        case 'TIMEOUT': return 'Công cụ truy vấn tồn kho quá thời gian.';
        default: return 'Chưa xác minh được kết quả phân tích. Xem Nhật ký Agent.';
    }
};

export const agentService = {
    async aiPurchaseProposalStatus(userId?: string, sessionId?: string) {
        await requireAgentUser(userId, ['ADMIN']);
        return getPurchaseScanStatus(sessionId);
    },
    async proposePurchases(userId?: string, request: PurchaseScanRequest = { scope: 'ALL' }) {
        const actor = await requireAgentUser(userId, ['ADMIN']);
        return enqueuePurchaseScan(actor, request);
    },
    async scanInventory(input: ScanInventoryInput = { triggerType: 'MANUAL_SCAN' }, userId?: string, execution?: ScanExecution) {
        userId = await requireAgentUser(userId);
        const triggerType = input.triggerType || 'MANUAL_SCAN';
        const createPending = input.createPendingPurchaseRequests === true;
        if (createPending && (triggerType !== 'MANUAL_ADMIN_SCAN' || input.inventoryObservationOnly || !execution))
            throw new AgentHttpError(403, 'Chỉ quản lý được yêu cầu quét và lập yêu cầu nhập chờ duyệt.');
        const settings = await getAgentSettings();

        if (!execution && triggerType === 'MANUAL_ADMIN_SCAN' && input.scanBatch !== true) {
            const now = Date.now();
            if (lastManualScanAt > 0 && now - lastManualScanAt < MANUAL_SCAN_COOLDOWN_MS) {
                const remaining = Math.ceil((MANUAL_SCAN_COOLDOWN_MS - (now - lastManualScanAt)) / 1000);
                return {
                    results: [],
                    createdPurchaseRequests: [],
                    cooldownRemainingSeconds: remaining,
                    agentWarning: `AI Agent vừa quét gần đây, vui lòng chờ ${remaining}s trước khi quét lại.`
                };
            }
        }

        const scanSessionId = execution?.id ?? `scan_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
        const scanStartedAtMs = Date.now();
        // Single-flight across processes: DB lock row + renewable lease, no in-memory session state.
        let syncHeartbeat: ReturnType<typeof setInterval> | undefined;
        let syncLockHeld = false;
        if (!execution) {
            const lock = await acquireSyncScanLock(scanSessionId, triggerType);
            if (!lock.acquired) {
                return {
                    results: [],
                    createdPurchaseRequests: [],
                    activeScanSessionId: lock.activeScanSessionId,
                    activeTriggerType: lock.activeTriggerType,
                    startedAt: lock.startedAt,
                    agentWarning: `AI Agent đang quét tồn kho, vui lòng chờ hoàn tất.`
                };
            }
            syncLockHeld = true;
            syncHeartbeat = setInterval(() => {
                void renewSyncScanLock(scanSessionId).catch(error =>
                    logger.warn(`[AgentScan] lease renew failed | sessionId=${scanSessionId} | ${error instanceof Error ? error.message : 'FAILED'}`));
            }, getScanConfig().heartbeatIntervalMs);
            syncHeartbeat.unref?.();
            if (triggerType === 'MANUAL_ADMIN_SCAN') {
                lastManualScanAt = Date.now();
            }
        }

        let sessionLog;
        try {
            const scanStartedAt = new Date();
            logger.info(`[AgentScan] SESSION START | sessionId=${scanSessionId} | trigger=${triggerType} | sourceType=${input.sourceType} | sourceId=${input.sourceId}`);
            sessionLog = execution ? { id: execution.logId } : await agentRepository.createLog({
                action: 'SCAN_INVENTORY_SESSION',
                input: JSON.stringify({ scanSessionId, triggerType, ...(createPending ? { createPendingPurchaseRequests: true } : {}), sourceType: input.sourceType, sourceId: input.sourceId, productIds: input.productIds, startedAt: scanStartedAt.toISOString() }),
                output: JSON.stringify({ scanSessionId }),
                reasoning: 'AI Agent bắt đầu quét tồn kho.',
                result: 'RUNNING',
                fallback_used: false,
                creator: userId ? { connect: { id: userId } } : undefined
            });

            if (!settings.enabled) {
                const log = await agentRepository.createLog({
                    action: 'SCAN_INVENTORY_DISABLED',
                    input: JSON.stringify({ scanSessionId, triggerType, productIds: input.productIds, sourceType: input.sourceType, sourceId: input.sourceId, note: input.note }),
                    output: JSON.stringify({ scanSessionId, skipped: true, reason: 'AI_DISABLED', notification: notificationForAiDisabled() }),
                    reasoning: 'AI Agent is disabled by system setting.',
                    result: 'SKIPPED_DISABLED',
                    fallback_used: false,
                    reference_type: 'SystemSetting',
                    reference_id: 'ai.enabled',
                    creator: userId ? { connect: { id: userId } } : undefined
                });

                await agentRepository.updateLog(sessionLog.id, {
                    result: createPending || input.scope === 'PRODUCT' ? 'SKIPPED' : 'SUCCESS',
                    reasoning: input.scope === 'PRODUCT' ? 'AI đang tắt; lượt đối chiếu sản phẩm đóng gói chưa chạy.' : 'AI Agent đã quét xong tồn kho (nhưng đang bị tắt).',
                    output: JSON.stringify({
                        scanSessionId,
                        finishedAt: new Date().toISOString(),
                        durationMs: Date.now() - scanStartedAtMs,
                        totalChecked: 0,
                        createdPurchaseRequestCount: 0,
                        skippedDuplicateCount: 0,
                        noSupplierCount: 0,
                        failedCount: 0,
                        stockOkCount: 0
                    })
                });


                const productFailures = input.scope === 'PRODUCT' ? (input.productIds ?? []).map(productId => ({
                    productId, reason: 'AI_DISABLED'
                })) : [];
                return { results: [toLogDto(log)], createdPurchaseRequests: [], scanSessionId,
                    sessionStatus: createPending || input.scope === 'PRODUCT' ? 'AI_DISABLED' : 'SUCCESS',
                    ...(input.scope === 'PRODUCT' ? { productGraph: { id: scanSessionId, products: [],
                        classifications: [], registeredBackendReads: 0, checkpointDurable: false,
                        auditDurable: true, evaluated: false, llmSelected: false, failures: productFailures } } : {}),
                    summary: { totalChecked: 0, createdPurchaseRequestCount: 0, skippedDuplicateCount: 0, noSupplierCount: 0, failedCount: productFailures.length, stockOkCount: 0 } };
            }

            if (input.inventoryObservationOnly === true || createPending) {
                const { runLiveReadOnlyGraph, runLiveProductReadOnlyGraph, logLiveGraphHold } =
                    await import('../workflows/orchestration/read-only-graph');
                const { pendingPurchaseReason, runPendingPurchaseBatch, purchaseReadKey } =
                    await import('../workflows/orchestration/pending-purchase-graph');
                type PurchaseReadSource = import('../workflows/orchestration/pending-purchase-graph').PurchaseReadSource;
                try {
                    if (!getScanConfig().orchestratorGraphEnabled)
                        throw new AgentHttpError(409, 'Chưa bật đầy đủ cấu hình phân tích tồn kho bằng AI.');
                    const scope = input.scope ?? 'ALL';
                    const { inventoryScanCandidates, resolveScanTargets, hasExplicitScanIds } = await import('./restricted-analysis');
                    const requestedIds = { ingredientIds: input.ingredientIds, productIds: input.productIds };
                    const explicitItems = hasExplicitScanIds(requestedIds);
                    let targets: ScanTarget[];
                    let skippedSafe: number;
                    if (execution?.targets) {
                        targets = execution.targets;
                        skippedSafe = execution.skippedSafe;
                    } else if (explicitItems) {
                        // Explicit IDs: load only those IDs; a kind without IDs yields 0 items.
                        const [ingredients, products] = await Promise.all([
                            input.ingredientIds?.length ? prisma.ingredient.findMany({
                                where: { isActive: true, deletedAt: null, id: { in: [...new Set(input.ingredientIds)] } },
                                select: { id: true, name: true }, orderBy: { id: 'asc' } }) : [],
                            input.productIds?.length ? prisma.product.findMany({
                                where: { isActive: true, requiresRecipe: false, deletedAt: null, pendingDeleteUntil: null,
                                    inventory: { isNot: null }, id: { in: [...new Set(input.productIds)] } },
                                select: { id: true, name: true }, orderBy: { id: 'asc' } }) : []
                        ]);
                        targets = resolveScanTargets(scope, requestedIds, [
                            ...ingredients.map(row => ({ ...row, kind: 'INGREDIENT' as const })),
                            ...products.map(row => ({ ...row, kind: 'PRODUCT' as const }))]);
                        skippedSafe = 0;
                    } else {
                        const candidates = await inventoryScanCandidates(scope);
                        targets = resolveScanTargets(scope, requestedIds, candidates.targets);
                        skippedSafe = candidates.skippedSafe;
                    }
                    if (execution && !execution.targets && explicitItems &&
                        targets.length !== new Set(input.ingredientIds ?? []).size + new Set(input.productIds ?? []).size)
                        throw new AgentHttpError(400, 'Một số mặt hàng không thuộc phạm vi quét hoặc không còn hoạt động.');
                    await execution?.initialize(targets, skippedSafe);
                    type ScanItem = PurchaseScanItem;
                    const items: ScanItem[] = new Array(targets.length);
                    const pendingReads = new Map<string, PurchaseReadSource>();
                    const observe = async (target: typeof targets[number], childSession: string): Promise<ScanItem> => {
                        pendingReads.delete(scanTargetKey(target));
                        let readItem: ScanItem | undefined;
                        try {
                            const graph = target.kind === 'PRODUCT'
                                ? await runLiveProductReadOnlyGraph({ scope: 'PRODUCT', productIds: [target.id],
                                    triggerType, inventoryObservationOnly: true,
                                    ...(createPending ? { purchasePlanning: true as const } : {}) }, userId, childSession, false)
                                : await runLiveReadOnlyGraph({ scope: 'INGREDIENT', ingredientIds: [target.id],
                                    triggerType, inventoryObservationOnly: true,
                                    ...(createPending ? { purchasePlanning: true as const } : {}) }, userId, childSession);
                            const observationVerified = graph.checkpointDurable &&
                                graph.trace.some(event => event.status === 'INVENTORY_OBSERVATION_VERIFIED');
                            // Project only the stock snapshot from this item's verified graph.
                            // Do not substitute current inventory, forecast or assumed supplier terms.
                            let stock: ScanItem['stock'];
                            if (observationVerified && 'productEvidence' in graph) {
                                const row = graph.productEvidence.find(value => value.productId === target.id);
                                if (row) stock = {
                                    physical: String(row.physical), reserved: String(row.reserved),
                                    available: String(row.usable), threshold: String(row.minThreshold),
                                    shortage: String(Math.max(0, row.minThreshold - row.usable)),
                                    unit: row.unit, batchCount: row.batchCount, expired: String(row.expired),
                                    nearExpiry: graph.classifications.includes('PRODUCT_NEAR_EXPIRY'),
                                    supplierCount: row.supplierCount,
                                    openPurchaseRequestCount: row.openPurchaseRequestCount
                                };
                            } else if (observationVerified && 'perception' in graph) {
                                const row = graph.perception?.find(value => value.ingredientId === target.id &&
                                    value.dataQualityStatus === 'VERIFIED');
                                if (row) stock = {
                                    physical: row.physicalQuantity, reserved: row.reservedQuantity,
                                    available: row.availableQuantity, threshold: row.thresholdQuantity,
                                    shortage: Prisma.Decimal.max(0, new Prisma.Decimal(row.thresholdQuantity)
                                        .minus(row.availableQuantity)).toString(),
                                    unit: row.baseUnit, batchCount: row.lotBreakdown.length,
                                    expired: row.excludedQuantityByReason.expired,
                                    qualityHold: row.excludedQuantityByReason.qualityHold,
                                    nearExpiry: graph.classifications.includes('NEAR_EXPIRY_FEFO'),
                                    ...(row.outstandingPurchaseRequests && !row.outstandingPurchaseRequestsTruncated ?
                                        { openPurchaseRequestCount: row.outstandingPurchaseRequests.length } : {})
                                };
                            }
                            const verified = observationVerified && Boolean(stock);
                            const reasonCode = verified ? undefined : graph.reason || 'INVENTORY_OBSERVATION_UNVERIFIED';
                            readItem = { ...target, graphId: graph.graphId, verified, attempts: 1,
                                ...(stock ? { stock } : {}),
                                ...(reasonCode ? { reasonCode, reason: inventoryScanFailureText(reasonCode) } : {}) };
                            if (!createPending || !verified || !stock) return readItem;
                            if (Number(stock.available) > Number(stock.threshold) &&
                                stock.openPurchaseRequestCount === 0 && graph.purchasePlan?.decision !== 'EXISTING') {
                                readItem.purchase = { state: 'NOT_NEEDED', reasonCode: 'NO_SHORTAGE',
                                    reason: pendingPurchaseReason('NO_SHORTAGE') };
                            } else if (graph.status !== 'SUCCEEDED' || !graph.purchasePlan ||
                                !graph.trace.some(event => event.status === 'PURCHASE_PLAN_VERIFIED')) {
                                const code = graph.reason || 'PURCHASE_PLAN_UNVERIFIED';
                                readItem.purchase = { state: 'BLOCKED', reasonCode: code, reason: pendingPurchaseReason(code) };
                            } else {
                                // Collect all verified reads before optimizing supplier-level costs.
                                pendingReads.set(target.kind + ':' + target.id, {
                                    graphId: graph.graphId, auditId: graph.log.id, scanSessionId: childSession,
                                    plan: graph.purchasePlan
                                });
                            }
                            return readItem;
                        } catch (error) {
                            if (readItem?.verified && createPending) {
                                readItem.purchase = { state: 'UNCONFIRMED', reasonCode: 'DRAFT_VERIFICATION_UNCONFIRMED',
                                    reason: pendingPurchaseReason('DRAFT_VERIFICATION_UNCONFIRMED') };
                                return readItem;
                            }
                            await logLiveGraphHold(userId, childSession, error);
                            const reasonCode = error instanceof Error && ['PROVIDER_TIMEOUT', 'PROVIDER_UNAVAILABLE', 'STALE_CONTEXT', 'FORBIDDEN',
                                'NOT_FOUND', 'ANOMALOUS_INVENTORY', 'INVALID_INVENTORY_SCOPE', 'INVALID_BASE_UNIT',
                                'INVALID_GRAPH_CHECKPOINT'].includes(error.message)
                                ? error.message : 'INVENTORY_OBSERVATION_UNVERIFIED';
                            return { ...target, verified: false, attempts: 1, reasonCode,
                                reason: inventoryScanFailureText(reasonCode) };
                        }
                    };
                    const scanCfg = getScanConfig();
                    const freshForMs = scanCfg.evidenceFreshMs;
                    const fresh = (at: number) => Date.now() - at < freshForMs;
                    const savedAt: number[] = [];
                    const persist = async (index: number, item: ScanItem) => {
                        items[index] = item;
                        savedAt[index] = Date.now();
                        await execution?.persist(item, pendingReads.get(scanTargetKey(item)));
                    };
                    const childId = (index: number, attempt: number) => scanSessionId + '_' + index + '_a' + attempt +
                        (execution ? '_' + execution.owner.slice(0, 8) : '');
                    const concurrency = execution ? scanCfg.concurrency : 1;
                    // The provider has its own admission limit. Workers consume every target,
                    // never truncate the scan at the concurrency value.
                    const runPass = async (indices: number[], task: (index: number) => Promise<void>) => {
                        let cursor = 0;
                        let stopped = false;
                        const workers = Array.from({ length: Math.min(concurrency, indices.length) }, async () => {
                            try {
                                while (!stopped && cursor < indices.length) {
                                    const index = indices[cursor++]!;
                                    await execution?.assertOwner();
                                    await task(index);
                                }
                            } catch (error) { stopped = true; throw error; }
                        });
                        const settled = await Promise.allSettled(workers);
                        const failed = settled.find(result => result.status === 'rejected');
                        if (failed?.status === 'rejected') throw failed.reason;
                    };
                    await runPass(targets.map((_, index) => index), async index => {
                        const target = targets[index]!;
                        const stored = execution?.completed[scanTargetKey(target)];
                        if (stored?.item.purchase?.state === 'CREATED' && stored.item.purchase.request) {
                            items[index] = stored.item;
                            savedAt[index] = Date.now();
                            return;
                        }
                        if (stored && (stored.item.excluded || (fresh(stored.savedAt) && stored.item.verified))) {
                            items[index] = stored.item.purchase?.reasonCode === 'SCAN_INCOMPLETE'
                                ? { ...stored.item, purchase: undefined }
                                : stored.item;
                            savedAt[index] = stored.savedAt;
                            if (stored.read && !stored.item.excluded) pendingReads.set(scanTargetKey(target), stored.read);
                            return;
                        }
                        if (execution) {
                            const cached = await tryReuseCachedAnalysis(target.kind, target.id);
                            if (cached) {
                                if (cached.read) pendingReads.set(scanTargetKey(target), cached.read);
                                await persist(index, cached.item);
                                return;
                            }
                        }
                        const attempts = (stored?.item.attempts ?? 0) + 1;
                        const item = await observe(target, childId(index, attempts));
                        const finalItem = { ...item, attempts, previousGraphId: stored?.item.graphId };
                        if (execution && finalItem.verified) {
                            await saveCachedItemAnalysis(target.kind, target.id, finalItem, pendingReads.get(scanTargetKey(target)));
                        }
                        await persist(index, finalItem);
                    });
                    // A long scan/restart may age only some of the saved evidence.
                    // Refresh those once, rather than repeating every item or using stale reads.
                    if (execution) await runPass(items.map((_, index) => index).filter(index =>
                        items[index]!.verified && items[index]!.purchase?.state !== 'CREATED' && !fresh(savedAt[index]!)), async index => {
                        const previous = items[index]!;
                        const item = await observe(targets[index]!, childId(index, previous.attempts + 1));
                        await persist(index, { ...item, attempts: previous.attempts + 1, previousGraphId: previous.graphId });
                    });
                    for (const [index, item] of items.entries()) {
                        if (!execution || !item.verified || item.purchase?.state === 'CREATED' || fresh(savedAt[index]!)) continue;
                        pendingReads.delete(scanTargetKey(item));
                        await persist(index, { ...item, purchase: { state: 'BLOCKED', reasonCode: 'GRAPH_EVIDENCE_STALE',
                            reason: pendingPurchaseReason('GRAPH_EVIDENCE_STALE') } });
                    }
                    const technicalFailures = items.filter(item => isTechnicalScanFailure(item));
                    const incompleteScan = items.length !== targets.length || technicalFailures.length > 0;
                    if (createPending && incompleteScan) {
                        // Preserve verified business decisions (e.g. existing PR), but never dispatch READY writes on technical failures.
                        for (const item of items) {
                            if (item.excluded) continue;
                            const read = pendingReads.get(item.kind + ':' + item.id);
                            if (!read) continue;
                            const p = read.plan;
                            item.purchase = p.decision === 'EXISTING'
                                ? { state: 'EXISTS', reasonCode: 'ACTIVE_REQUEST_EXISTS', requests: p.requests,
                                    reason: p.review?.message ?? 'Đã có PR đang mở.', review: p.review }
                                : { state: 'BLOCKED', reasonCode: 'SCAN_INCOMPLETE',
                                reason: 'Phiên tạm dừng do có mặt hàng lỗi kỹ thuật; chưa lập yêu cầu nhập hàng.' };
                        }
                    } else if (createPending && pendingReads.size) {
                        await execution?.beginAggregation();
                        const outcomes = await runPendingPurchaseBatch(userId, [...pendingReads.values()], execution ?
                            { batchId: execution.id, beforeCommit: execution.assertOwner } : undefined);
                        for (const item of items) {
                            if (item.excluded) continue;
                            const read = pendingReads.get(item.kind + ':' + item.id);
                            if (read) item.purchase = outcomes.get(purchaseReadKey(read.plan));
                        }
                    }
                    const verifiedCount = items.filter(item => item.verified).length;
                    const createdPurchaseRequests = [...new Map(items.flatMap(item => item.purchase?.state === 'CREATED' && item.purchase.request
                        ? [[item.purchase.request.purchaseRequestId, { id: item.purchase.request.purchaseRequestId, requestNumber: item.purchase.request.requestNumber,
                            supplierName: item.purchase.request.supplierName, status: item.purchase.request.requestStatus }] as const] : [])).values()];
                    const purchaseBlocked = items.filter(item => item.purchase?.state === 'BLOCKED' || item.purchase?.state === 'UNCONFIRMED').length;
                    const scanSummary = { scope, total: targets.length, skippedSafe, verified: verifiedCount,
                        failed: targets.length - verifiedCount,
                        purchaseRequestsCreated: createdPurchaseRequests.length, purchaseBlocked, items };
                    await agentRepository.updateLog(sessionLog.id, {
                        result: verifiedCount !== targets.length ? 'FAILED' : purchaseBlocked > 0 ? 'SKIPPED' : 'SUCCESS',
                        reasoning: createPending ? 'Đã kiểm tra tồn kho và lập yêu cầu nhập hàng chờ duyệt.' : 'Phân tích tồn kho chỉ đọc theo phạm vi.',
                        output: JSON.stringify({ scanSessionId, ...scanSummary, createdPurchaseRequestCount: createdPurchaseRequests.length })
                    });
                    return { results: [], createdPurchaseRequests, scanSessionId, scanSummary,
                        sessionStatus: createPending ?
                            (incompleteScan ? 'PURCHASE_SCAN_BLOCKED' :
                                (verifiedCount === targets.length && purchaseBlocked === 0 ? 'PURCHASE_SCAN_COMPLETED' : 'PURCHASE_SCAN_PARTIAL')) :
                            (verifiedCount === targets.length ? 'GRAPH_READONLY_VERIFIED' : 'GRAPH_READONLY_HELD') };
                } finally {
                    clearSessionRetryBudget(scanSessionId);
                }
            }
            // Explicit opt-in safety bridge. In this mode the existing AgentWorkflow's
            // real LangGraph reads current Prisma stock, persists node/edge audit and
            // RETURNS before any legacy proposal write. Until the PostgreSQL graph
            // checkpoint+approval adapter is verified there is no automatic procurement.
            if (input.scope === 'PRODUCT') {
                const { runLiveProductReadOnlyGraph, logLiveGraphHold } = await import('../workflows/orchestration/read-only-graph');
                const productIds = input.productIds ?? [];
                if (input.ingredientIds?.length || !productIds.length || productIds.length > 4 ||
                    new Set(productIds).size !== productIds.length) throw new AgentHttpError(400, 'INVALID_INVENTORY_SCOPE');
                const graphs: Awaited<ReturnType<typeof runLiveProductReadOnlyGraph>>[] = [];
                const graphLogs = [];
                const productFailures: Array<{ productId: string; reason: string }> = [];
                for (const [index, productId] of productIds.entries()) {
                    const itemSessionId = `${scanSessionId}_${index + 1}`;
                    try {
                        const graph = await runLiveProductReadOnlyGraph({ scope: 'PRODUCT',
                            productIds: [productId], triggerType }, userId, itemSessionId, false);
                        graphs.push(graph);
                        graphLogs.push(toLogDto(graph.log));
                    } catch (error) {
                        graphLogs.push(toLogDto(await logLiveGraphHold(userId, itemSessionId, error)));
                        productFailures.push({ productId, reason: error instanceof Error && error.message.trim()
                            ? error.message : 'Không lấy được bằng chứng tồn kho sản phẩm.' });
                    }
                }
                const products = graphs.flatMap(graph => graph.productEvidence);
                const registeredBackendReads = graphs.reduce((total, graph) => total + graph.registeredBackendReads, 0);
                const evidenceComplete = productFailures.length === 0 && products.length === productIds.length &&
                    registeredBackendReads === productIds.length;
                const graphStatus = evidenceComplete ? 'PRODUCT_READONLY_REVIEW' : products.length ? 'PARTIAL' : 'GRAPH_READONLY_HELD';
                await agentRepository.updateLog(sessionLog.id, {
                    result: evidenceComplete ? 'SUCCESS' : 'SKIPPED',
                    reasoning: 'Packaged-product read-only inventory analysis; no purchase writes.',
                    output: JSON.stringify({ scanSessionId, status: graphStatus, total: productIds.length,
                        scanned: products.length, failed: productFailures.length,
                        graphIds: graphs.map(graph => graph.graphId), createdPurchaseRequestCount: 0 })
                });
                return { results: graphLogs, createdPurchaseRequests: [], scanSessionId, sessionStatus: graphStatus,
                    productGraph: { id: graphs.map(graph => graph.graphId).join(','), products,
                        classifications: [...new Set(graphs.flatMap(graph => graph.classifications))],
                        registeredBackendReads, checkpointDurable: graphs.length === productIds.length && graphs.every(graph => graph.checkpointDurable),
                        auditDurable: graphs.length + productFailures.length === productIds.length,
                        evaluated: graphs.length > 0 && graphs.every(graph => graph.trace.some(event => event.node === 'product_analysis')),
                        llmSelected: graphs.length > 0 && graphs.every(graph => graph.trace.some(event => event.node === 'product_llm_selection' && event.status === 'NATIVE_TOOL_CALL_VERIFIED')),
                        failures: productFailures } };
            }
            if (process.env.AGENT_GRAPH_READONLY === 'YES') {
                // Keep the optional graph bridge out of the default legacy import path.
                // Mocked AgentService tests intentionally do not load Prisma.Decimal,
                // and production scans must not require LangGraph unless opted in.
                const { runLiveReadOnlyGraph, logLiveGraphHold } = await import('../workflows/orchestration/read-only-graph');
                let graph;
                let graphLog;
                try {
                    graph = await runLiveReadOnlyGraph(input, userId, scanSessionId);
                    graphLog = graph.log;
                } catch (error) {
                    graphLog = await logLiveGraphHold(userId, scanSessionId, error);
                }
                const verified = Boolean(graph?.verified);
                const purchasingGraph = process.env.AGENT_GRAPH_PURCHASING === 'YES';
                const proposalReference = purchasingGraph ? graph?.proposalReference : undefined;
                const purchaseRequestId = purchasingGraph ? graph?.purchaseRequestId : undefined;
                const pendingHuman = purchasingGraph && graph?.status === 'AWAITING_APPROVAL' &&
                    Boolean(proposalReference);
                await agentRepository.updateLog(sessionLog.id, {
                    result: verified || pendingHuman || purchaseRequestId ? 'SUCCESS' : 'SKIPPED',
                    reasoning: purchasingGraph
                        ? 'Live D4 Graph proposal/approval boundary; Backend alone authorizes PR after current ADMIN decision.'
                        : verified ? 'Real LangGraph read-only preflight verified; writes disabled.' :
                            'Real LangGraph read-only preflight held; no proposal or purchase writes.',
                    output: JSON.stringify({
                        scanSessionId, graphId: graph?.graphId ?? null,
                        status: purchasingGraph ? graph?.status ?? 'HELD_POLICY' :
                            verified ? 'GRAPH_READONLY_VERIFIED' : 'GRAPH_READONLY_HELD',
                        createdPurchaseRequestCount: purchaseRequestId ? 1 : 0,
                        createdProposalCount: proposalReference ? 1 : 0,
                        graphCheckpointDurable: graph?.checkpointDurable === true
                    })
                });
                return {
                    results: [toLogDto(graphLog)],
                    createdPurchaseRequests: purchaseRequestId ? [{ id: purchaseRequestId }] : [],
                    createdProposals: proposalReference ? [proposalReference] : [], scanSessionId,
                    sessionStatus: purchasingGraph ? graph?.status ?? 'GRAPH_PURCHASING_HELD' :
                        verified ? 'GRAPH_READONLY_VERIFIED' : 'GRAPH_READONLY_HELD',
                    graph: graph ? { id: graph.graphId, source: graph.source,
                        trace: graph.trace, classifications: graph.classifications,
                        checkpointDurable: graph.checkpointDurable === true, auditDurable: true,
                        ...(purchasingGraph ? { proposalReference, purchaseRequestId } : {}),
                        ...(process.env.AGENT_D4_PURCHASING_INTELLIGENCE === 'YES' ? {
                            registeredBackendReads: graph.registeredBackendReads,
                            d4Plan: graph.d4Plan ?? null,
                            d4Recommendation: graph.d4Recommendation ?? null,
                            d4ThresholdScenario: graph.d4ThresholdScenario ?? null
                        } : {}) } : null,
                    agentWarning: purchasingGraph ?
                        'LangGraph purchasing: proposal requires a separate current ADMIN decision; no autoapproval, PO or supplier dispatch.' :
                        'LangGraph READ_ONLY: purchasing WRITE/approval is not authorized by this analysis; no purchase created.'
                };
            }

            const scope: ScanInventoryScope = input.scope || 'ALL';
            const demandAsOf = new Date();
            const inventories = scope === 'INGREDIENT' ? [] : await agentRepository.findInventories(input.productIds);
            const results = [];
            const createdPurchaseRequests: never[] = [];
            const createdProposals = [];

            for (const inventory of inventories) {
                const product = inventory.product;
                try {
                    const minThreshold = settings.defaultMinThreshold ?? inventory.minThreshold;
                    const supplierProduct = product.supplierProducts.find((sp) => isSupplierActive(sp.supplier));

                    const planningDays = settings.reorderPlanningDays;

                    const { totalSold30d: totalSold } = await agentRepository.getSalesData(product.id, demandAsOf);
                    const averageDailySales = totalSold / 30;

                    // Dùng calculateReorderPoint chung — đồng bộ tiêu chí với recommendationService
                    const leadTimeDays = supplierProduct?.leadTimeDays && supplierProduct.leadTimeDays > 0 ? supplierProduct.leadTimeDays : 0;
                    const { baseDailySales, effectiveLeadTimeDays, safetyStock, reorderPoint } = calculateReorderPoint(averageDailySales, leadTimeDays);
                    const delayBufferDays = DELAY_BUFFER_DAYS;
                    const bufferDays = SAFETY_BUFFER_DAYS;

                    const targetStock = baseDailySales > 0
                        ? Math.ceil(baseDailySales * (planningDays + effectiveLeadTimeDays + bufferDays))
                        : minThreshold;
                    const minimumReorderQty = supplierProduct?.minOrderQuantity && supplierProduct.minOrderQuantity > 0 ? supplierProduct.minOrderQuantity : 1;
                    const recommendedQty = Math.max(targetStock - inventory.quantity, minimumReorderQty, minThreshold - inventory.quantity, 1);
                    const backupSuppliers = product.supplierProducts
                        .filter((sp) => sp.supplierId !== supplierProduct?.supplierId && isSupplierActive(sp.supplier))
                        .map((sp) => ({
                            supplierId: sp.supplierId,
                            supplierName: sp.supplier.name,
                            isPreferred: sp.isPreferred,
                            leadTimeDays: sp.leadTimeDays,
                            moq: sp.minOrderQuantity,
                            purchasePrice: Number(sp.price)
                        }));
                    const currentQty = inventory.quantity;
                    const reservedQty = inventory.reservedStock ?? 0;
                    const availableStock = currentQty - reservedQty;

                    const baseOutput = {
                        scanSessionId,
                        triggerType,
                        sourceType: input.sourceType,
                        sourceId: input.sourceId,
                        productId: inventory.productId,
                        productName: product.name,
                        sku: product.sku,
                        quantity: inventory.quantity,
                        reservedStock: reservedQty,
                        availableStock,
                        minThreshold,
                        safetyStock,
                        recommendedThreshold: targetStock
                    };

                    const baseInput = {
                        ...baseOutput,
                        note: input.note,
                        inventoryId: inventory.id,
                        avgDailySales: Number(averageDailySales.toFixed(2)),
                        reorderPlanningPeriod: settings.reorderPlanningPeriod,
                        reorderPlanningDays: planningDays,
                        leadTimeDays: supplierProduct?.leadTimeDays ?? null,
                        delayBufferDays,
                        reorderPoint,
                        recommendedQty,
                        backupSuppliers,
                        capacityNote: 'SupplierProduct hiện chưa có availableQuantity/capacity; Agent không tự kết luận nhà cung cấp đủ hay thiếu.'
                    };

                    if (product.pendingDeleteUntil) {
                        const log = await agentRepository.createLog({
                            action: 'SCAN_INVENTORY_SKIP',
                            input: JSON.stringify(baseInput),
                            output: JSON.stringify({
                                ...baseOutput,
                                skipped: true,
                                reason: 'PRODUCT_PENDING_DELETE',
                                inventoryId: inventory.id,
                                message: 'Sản phẩm đang chờ xoá nên Agent không tạo yêu cầu nhập hàng.'
                            }),
                            reasoning: 'Sản phẩm đang chờ xoá nên Agent không tạo yêu cầu nhập hàng.',
                            result: 'SKIPPED',
                            fallback_used: false,
                            reference_type: 'Inventory',
                            reference_id: inventory.id,
                            creator: userId ? { connect: { id: userId } } : undefined
                        });
                        results.push(toLogDto(log));
                        continue;
                    }

                    const startOfToday = new Date();
                    startOfToday.setHours(0, 0, 0, 0);
                    const activeBatches = inventory.batches?.filter(b => b.quantity > 0) || [];

                    for (const batch of activeBatches) {
                        const expDate = new Date(batch.expirationDate);
                        const diffTime = expDate.getTime() - startOfToday.getTime();
                        const daysLeft = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

                        let warningType = 'SAFE';
                        let actionLabel = 'SCAN_INVENTORY_SAFE';
                        let reasoning = 'Lô hàng an toàn.';
                        let title = 'Thông báo lô hàng';
                        let actionMsg = 'Không cần xử lý';

                        if (daysLeft < 0) {
                            warningType = 'EXPIRED';
                            actionLabel = 'SCAN_INVENTORY_EXPIRED';
                            reasoning = 'Phát hiện lô hàng hết hạn cần xử lý xuất hủy.';
                            title = 'Cảnh báo lô hàng hết hạn';
                            actionMsg = 'Khóa lô và yêu cầu điều chỉnh/hủy';
                        } else if (daysLeft <= 3) {
                            warningType = 'CRITICAL_EXPIRY';
                            actionLabel = 'SCAN_INVENTORY_CRITICAL_EXPIRY';
                            reasoning = 'Phát hiện lô hàng sắp hết hạn mức độ nghiêm trọng.';
                            title = 'Cảnh báo lô hàng cực kỳ cận hạn';
                            actionMsg = 'Đề xuất bán gấp/khuyến mãi';
                        } else if (daysLeft <= 7) {
                            warningType = 'NEAR_EXPIRY';
                            actionLabel = 'SCAN_INVENTORY_NEAR_EXPIRY';
                            reasoning = 'Phát hiện lô hàng sắp hết hạn cần đẩy bán nhanh.';
                            title = 'Cảnh báo lô hàng cận hạn';
                            actionMsg = 'Theo dõi hoặc chuẩn bị khuyến mãi';
                        }

                        if (warningType !== 'SAFE') {
                            const dedupeKey = `batch_expiry_${inventory.productId}_${batch.id}_${warningType}_${startOfToday.toISOString().split('T')[0]}`;

                            const existingLog = await prisma.agentLog.findFirst({
                                where: { action: actionLabel, output: { contains: dedupeKey } }
                            });

                            if (!existingLog) {
                                const message = `AI Agent phát hiện sản phẩm ${product.name}, lô ${batch.batchCode} ${warningType === 'EXPIRED' ? 'đã hết hạn' : 'sắp hết hạn trong ' + daysLeft + ' ngày'}.`;
                                const log = await agentRepository.createLog({
                                    action: actionLabel,
                                    input: JSON.stringify(baseInput),
                                    output: JSON.stringify({
                                        ...baseOutput,
                                        reason: warningType,
                                        inventoryId: inventory.id,
                                        message,
                                        batchId: batch.id,
                                        dedupeKey,
                                        notification: {
                                            title,
                                            description: message,
                                            productName: product.name,
                                            batchCode: batch.batchCode,
                                            quantity: batch.quantity,
                                            expirationDate: batch.expirationDate,
                                            daysLeft,
                                            action: actionMsg,
                                            actionLabel: "Xem chi tiết lô",
                                            actionUrl: `/admin/inventory/${inventory.productId}`
                                        }
                                    }),
                                    reasoning,
                                    result: 'WARNING',
                                    fallback_used: false,
                                    reference_type: 'Inventory',
                                    reference_id: inventory.id,
                                    creator: userId ? { connect: { id: userId } } : undefined
                                });
                                results.push(toLogDto(log));
                            }
                        }
                    }

                    if (availableStock > reorderPoint) {
                        const log = await agentRepository.createLog({
                            action: 'SCAN_INVENTORY_STOCK_OK',
                            input: JSON.stringify(baseInput),
                            output: JSON.stringify({
                                ...baseOutput,
                                skipped: true,
                                reason: 'STOCK_OK',
                                inventoryId: inventory.id,
                                message: 'AI Agent đã quét xong, tồn kho vẫn an toàn'
                            }),
                            reasoning: 'Tồn kho vẫn đang ở mức an toàn.',
                            result: 'STOCK_OK',
                            fallback_used: false,
                            reference_type: 'Inventory',
                            reference_id: inventory.id,
                            creator: userId ? { connect: { id: userId } } : undefined
                        });
                        results.push(toLogDto(log));
                        continue;
                    }

                    if (availableStock === reorderPoint && availableStock > 0) {
                        const log = await agentRepository.createLog({
                            action: 'SCAN_INVENTORY_WARNING',
                            input: JSON.stringify(baseInput),
                            output: JSON.stringify({
                                ...baseOutput,
                                skipped: true,
                                reason: 'THRESHOLD_REACHED',
                                inventoryId: inventory.id,
                                message: `AI Agent tự động quét tồn kho sản phẩm ${product.name}. Khả dụng ${availableStock}, ngưỡng ${minThreshold}. Sản phẩm cần nhập hàng.`
                            }),
                            reasoning: 'Tồn kho khả dụng vừa chạm ngưỡng, ghi nhận cảnh báo nhưng chưa tạo PR.',
                            result: 'WARNING',
                            fallback_used: false,
                            reference_type: 'Inventory',
                            reference_id: inventory.id,
                            creator: userId ? { connect: { id: userId } } : undefined
                        });
                        results.push(toLogDto(log));
                        continue;
                    }

                    const openPurchaseRequest = await agentRepository.findOpenPurchaseRequest(inventory.productId, inventory.id);
                    if (openPurchaseRequest) {
                        const isPRSupplierActive = isSupplierActive(openPurchaseRequest.supplier);

                        if (!isPRSupplierActive) {
                            const suggestedSuppliers = product.supplierProducts
                                .filter((sp) => sp.supplierId !== openPurchaseRequest.supplier?.id && isSupplierActive(sp.supplier))
                                .map((sp) => ({
                                    supplierId: sp.supplierId,
                                    supplierName: sp.supplier.name,
                                    isPreferred: sp.isPreferred,
                                    leadTimeDays: sp.leadTimeDays,
                                    moq: sp.minOrderQuantity,
                                    purchasePrice: Number(sp.price)
                                }));

                            const reasoning = suggestedSuppliers.length > 0
                                ? 'Đã có yêu cầu nhập hàng đang chờ xử lý nhưng nhà cung cấp của yêu cầu này hiện đã bị tắt. Agent tìm thấy nhà cung cấp thay thế đang hoạt động.'
                                : 'Đã có yêu cầu nhập hàng đang chờ xử lý nhưng nhà cung cấp của yêu cầu này hiện đã bị tắt. Không có nhà cung cấp thay thế đang hoạt động.';

                            const log = await agentRepository.createLog({
                                action: 'SCAN_INVENTORY_SKIP_DUPLICATE',
                                input: JSON.stringify(baseInput),
                                output: JSON.stringify({
                                    ...baseOutput,
                                    skipped: true,
                                    reason: 'EXISTING_PR_SUPPLIER_INACTIVE',
                                    inventoryId: inventory.id,
                                    existingPurchaseRequestId: openPurchaseRequest.id,
                                    existingPurchaseRequestStatus: openPurchaseRequest.status,
                                    supplierId: openPurchaseRequest.supplier?.id ?? null,
                                    supplierName: openPurchaseRequest.supplier?.name ?? null,
                                    supplierStatus: 'INACTIVE',
                                    suggestedSuppliers,
                                    message: `AI Agent bỏ qua sản phẩm ${product.name} vì đã có yêu cầu nhập hàng đang xử lý.`,
                                    notification: {
                                        title: "Yêu cầu nhập hàng dùng nhà cung cấp đã tắt",
                                        description: `Sản phẩm ${product.name} đang có yêu cầu nhập hàng chờ xử lý, nhưng nhà cung cấp ${openPurchaseRequest.supplier?.name ?? 'chưa được gán'} hiện không khả dụng.`,
                                        actionLabel: "Xem yêu cầu nhập hàng",
                                        actionUrl: `/admin/purchase-requests/${openPurchaseRequest.id}`
                                    }
                                }),
                                reasoning,
                                result: 'SKIPPED',
                                fallback_used: true,
                                reference_type: 'Inventory',
                                reference_id: inventory.id,
                                creator: userId ? { connect: { id: userId } } : undefined
                            });
                            results.push(toLogDto(log));
                            continue;
                        } else {
                            const reasoning = 'Đã có yêu cầu nhập hàng đang chờ xử lý, Agent không tạo thêm yêu cầu mới để tránh trùng.';
                            const log = await agentRepository.createLog({
                                action: 'SCAN_INVENTORY_SKIP_DUPLICATE',
                                input: JSON.stringify(baseInput),
                                output: JSON.stringify({
                                    ...baseOutput,
                                    skipped: true,
                                    reason: 'ACTIVE_PR_EXISTS',
                                    inventoryId: inventory.id,
                                    purchaseRequestId: openPurchaseRequest.id,
                                    message: `AI Agent bỏ qua sản phẩm ${product.name} vì đã có yêu cầu nhập hàng đang xử lý.`,
                                    notification: notificationForDuplicatePurchaseRequest(product.name, openPurchaseRequest.id)
                                }),
                                reasoning,
                                result: 'SKIPPED_DUPLICATE',
                                fallback_used: true,
                                reference_type: 'Inventory',
                                reference_id: inventory.id,
                                creator: userId ? { connect: { id: userId } } : undefined
                            });
                            results.push(toLogDto(log));
                            continue;
                        }
                    }

                    if (product.supplierProducts.length === 0) {
                        const reasoning = 'Sản phẩm chưa được liên kết với nhà cung cấp.';
                        const log = await agentRepository.createLog({
                            action: 'SCAN_INVENTORY_NO_SUPPLIER',
                            input: JSON.stringify(baseInput),
                            output: JSON.stringify({
                                ...baseOutput,
                                skipped: true,
                                reason: 'NO_SUPPLIER',
                                inventoryId: inventory.id,
                                message: `AI Agent phát hiện sản phẩm ${product.name} chưa có nhà cung cấp.`,
                                notification: notificationForNoSupplier(product.name)
                            }),
                            reasoning,
                            result: 'NO_SUPPLIER',
                            fallback_used: true,
                            reference_type: 'Inventory',
                            reference_id: inventory.id,
                            creator: userId ? { connect: { id: userId } } : undefined
                        });
                        results.push(toLogDto(log));
                        continue;
                    }

                    if (!supplierProduct) {
                        const reasoning = 'Nhà cung cấp của sản phẩm đang bị vô hiệu hóa.';
                        const log = await agentRepository.createLog({
                            action: 'SCAN_INVENTORY_INACTIVE_SUPPLIER',
                            input: JSON.stringify(baseInput),
                            output: JSON.stringify({
                                ...baseOutput,
                                skipped: true,
                                reason: 'SUPPLIERS_INACTIVE',
                                inventoryId: inventory.id,
                                supplierIds: product.supplierProducts.map((sp) => sp.supplierId),
                                inactiveSupplierIds: product.supplierProducts.filter((sp) => !isSupplierActive(sp.supplier)).map((sp) => sp.supplierId),
                                message: `AI Agent phát hiện sản phẩm ${product.name} chưa có nhà cung cấp.`,
                                notification: notificationForInactiveSupplier(product.name)
                            }),
                            reasoning,
                            result: 'SKIPPED',
                            fallback_used: true,
                            reference_type: 'Inventory',
                            reference_id: inventory.id,
                            creator: userId ? { connect: { id: userId } } : undefined
                        });
                        results.push(toLogDto(log));
                        continue;
                    }

                    if (triggerType === 'PURCHASE_RECEIVED') {
                        const reasoningWarning = 'Sau khi nhận hàng, tồn kho vẫn thấp hơn mức cần thiết. Admin cần kiểm tra lại số lượng nhập hoặc tạo yêu cầu bổ sung.';
                        const log = await agentRepository.createLog({
                            action: 'SCAN_INVENTORY_WARNING',
                            input: JSON.stringify(baseInput),
                            output: JSON.stringify({
                                ...baseOutput,
                                skipped: true,
                                reason: 'RECEIVED_BUT_LOW_STOCK',
                                inventoryId: inventory.id,
                                message: reasoningWarning,
                                notification: {
                                    title: "Tồn kho vẫn thấp sau khi nhập hàng",
                                    description: `Sản phẩm "${product.name}" vẫn dưới ngưỡng tồn kho sau khi nhập hàng.`,
                                    actionLabel: "Kiểm tra tồn kho",
                                    actionUrl: `/admin/inventory`
                                }
                            }),
                            reasoning: reasoningWarning,
                            result: 'WARNING',
                            fallback_used: false,
                            reference_type: 'Inventory',
                            reference_id: inventory.id,
                            creator: userId ? { connect: { id: userId } } : undefined
                        });
                        results.push(toLogDto(log));
                        continue;
                    }

                    // BUG 2 FIX: Cảnh báo khi có NCC backup giao nhanh hơn đáng kể (>2x) so với NCC được chọn.
                    // Chỉ ghi warning vào reasoning log, KHÔNG thay đổi NCC đã được chọn.
                    let backupSupplierWarning: string | null = null;
                    const selectedLeadTime = supplierProduct.leadTimeDays ?? 0;
                    if (backupSuppliers.length > 0 && selectedLeadTime > 0) {
                        const fasterBackup = backupSuppliers
                            .filter(b => b.leadTimeDays < selectedLeadTime)
                            .sort((a, b) => a.leadTimeDays - b.leadTimeDays)[0];
                        if (fasterBackup && selectedLeadTime > fasterBackup.leadTimeDays * 2) {
                            const leadTimeDiff = selectedLeadTime - fasterBackup.leadTimeDays;
                            const priceDiff = fasterBackup.purchasePrice - Number(supplierProduct.price);
                            const priceSign = priceDiff >= 0 ? '+' : '';
                            backupSupplierWarning = `[Goi y NCC thay the] ${fasterBackup.supplierName} giao nhanh hon ${leadTimeDiff} ngay so voi NCC duoc chon (${supplierProduct.supplier.name}), gia chi chenh ${priceSign}${Math.abs(priceDiff).toFixed(0)} tren moi don vi hang.`;
                        }
                    }

                    const reasoning = withOptionalText(
                        planningReasoningText(
                            inventory,
                            minThreshold,
                            recommendedQty,
                            settings.reorderPlanningPeriod,
                            planningDays,
                            leadTimeDays,
                            delayBufferDays,
                            averageDailySales,
                            supplierProduct.supplier.name
                        ),
                        [
                            availableStock === 0 ? 'Tồn kho khả dụng đã bằng 0, cần ưu tiên tạo yêu cầu nhập hàng khẩn cấp.' : null,
                            backupSupplierWarning,
                            settings.promptPrefix,
                            settings.slogan
                        ]
                    );
                    const proposal = await agentRepository.proposeInventoryPurchase(inventory, supplierProduct, recommendedQty, reasoning, userId);
                    createdProposals.push(proposal);
                    const log = await agentRepository.createLog({
                        action: 'SCAN_INVENTORY_PROPOSE_PURCHASE', input: JSON.stringify(baseInput),
                        output: JSON.stringify({ ...baseOutput, proposalId: proposal.proposalId, version: proposal.version,
                            contentHash: proposal.contentHash, snapshot: proposal.snapshot, reason: 'PROPOSED',
                            message: 'Đã tạo đề xuất nhập hàng; cần ADMIN duyệt đúng phiên bản tại Backend.' }),
                        reasoning, result: 'RECOMMENDED', fallback_used: true,
                        reference_type: 'AgentPurchaseProposal', reference_id: proposal.proposalId,
                        creator: userId ? { connect: { id: userId } } : undefined
                    });
                    results.push(toLogDto(log));
                } catch (error) {
                    const errorMessage = error instanceof Error ? error.message : String(error);
                    const failureInput = {
                        scanSessionId,
                        triggerType,
                        sourceType: input.sourceType,
                        sourceId: input.sourceId,
                        note: input.note,
                        inventoryId: inventory.id,
                        productId: inventory.productId,
                        productName: product.name
                    };
                    const failureOutput = {
                        scanSessionId,
                        triggerType,
                        sourceType: input.sourceType,
                        sourceId: input.sourceId,
                        reason: 'SERVER_ERROR',
                        message: 'AI Agent không thể kiểm tra tồn kho cho sản phẩm này.',
                        errorMessage,
                        productId: inventory.productId,
                        productName: product.name,
                        inventoryId: inventory.id,
                        notification: notificationForAgentFailed()
                    };
                    logger.error(`[AgentScan] FAILED | product="${product.name}" (${inventory.productId}) | error="${errorMessage}"`, { input: failureInput, output: failureOutput });
                    const log = await agentRepository.createLog({
                        action: 'SCAN_INVENTORY_FAILED',
                        input: JSON.stringify(failureInput),
                        output: JSON.stringify(failureOutput),
                        reasoning: 'AI Agent failed while scanning inventory.',
                        result: 'FAILED',
                        fallback_used: false,
                        error_message: errorMessage,
                        reference_type: 'Inventory',
                        reference_id: inventory.id,
                        creator: userId ? { connect: { id: userId } } : undefined
                    });
                    results.push(toLogDto(log));
                }
            }

            // --- Ingredient BOM / FEFO Scan Loop (UC-03, UC-06, UC-07, UC-08) ---
            let resolvedIngredientIds: string[] | undefined = input.ingredientIds?.length ? [...input.ingredientIds] : undefined;
            if (!resolvedIngredientIds && input.productIds?.length && agentRepository.resolveIngredientIdsFromProducts) {
                const fromProducts = await agentRepository.resolveIngredientIdsFromProducts(input.productIds);
                if (fromProducts.length > 0) {
                    resolvedIngredientIds = fromProducts;
                }
            }

            const shouldScanIngredients =
                scope === 'INGREDIENT' ||
                (scope === 'ALL' && (!input.productIds?.length || Boolean(resolvedIngredientIds?.length)));

            const ingredients: AgentIngredientRecord[] =
                shouldScanIngredients && agentRepository.findIngredientsForScan
                    ? await agentRepository.findIngredientsForScan(resolvedIngredientIds)
                    : [];

            let ingredientLowCount = 0;
            let ingredientExpiringCount = 0;
            let ingredientProposalCreatedCount = 0;

            for (const ingredient of ingredients) {
                try {
                    const unit = ingredient.baseUnit || 'g';
                    const minThreshold = Number(ingredient.minThreshold ?? settings.defaultMinThreshold ?? 10);
                    const supplierLinks = ingredient.supplierLinks ?? [];
                    const activeSupplierLink = supplierLinks.find((sl) => isSupplierActive(sl.supplier));
                    const planningDays = settings.reorderPlanningDays;

                    const consumption = await agentRepository.getIngredientConsumption(ingredient.id, 30, demandAsOf);
                    const averageDailyConsumption = consumption.dailyConsumption30d;

                    const leadTimeDays = activeSupplierLink?.leadTimeDays && activeSupplierLink.leadTimeDays > 0 ? activeSupplierLink.leadTimeDays : 0;
                    const { baseDailySales, effectiveLeadTimeDays, safetyStock, reorderPoint } = calculateReorderPoint(
                        averageDailyConsumption,
                        leadTimeDays,
                        DELAY_BUFFER_DAYS,
                        SAFETY_BUFFER_DAYS,
                        Math.max(1, minThreshold)
                    );
                    //tính nhu cầu hàng cần nhập
                    const delayBufferDays = DELAY_BUFFER_DAYS;
                    const bufferDays = SAFETY_BUFFER_DAYS;

                    const startOfToday = new Date();
                    startOfToday.setHours(0, 0, 0, 0);
                    const allBatches = ingredient.batches ?? [];
                    const positiveBatches = allBatches.filter((b) => Number(b.quantityRemaining) > 0);
                    // Quality holds and expired lots are never counted as usable inventory.
                    const unexpiredBatches = positiveBatches.filter(
                        (b) => (!b.qualityStatus || b.qualityStatus === 'AVAILABLE') &&
                            (!b.expirationDate || new Date(b.expirationDate).getTime() > Date.now())
                    );

                    const currentQty = Number(ingredient.quantity || 0);
                    const reservedQty = Number(ingredient.reserved || 0);
                    const unexpiredSum = unexpiredBatches.reduce((sum, b) => sum + Number(b.quantityRemaining), 0);
                    const effectiveStock = positiveBatches.length > 0 ? Math.min(currentQty, unexpiredSum) : currentQty;
                    const availableStock = Math.max(0, effectiveStock - reservedQty);

                    const convQty = Math.max(1, Number(activeSupplierLink?.conversionQuantity || 1));
                    const minOrderPacks = Math.max(1, Number(activeSupplierLink?.minOrderQuantity || 1));
                    const targetStock = averageDailyConsumption > 0
                        ? Math.ceil(baseDailySales * (planningDays + effectiveLeadTimeDays + bufferDays))
                        : Math.max(minThreshold * 2, minThreshold + convQty);
                    const rawDeficit = Math.max(targetStock - availableStock, minThreshold - availableStock, 0);
                    const neededPacks = Math.max(minOrderPacks, Math.ceil(rawDeficit / convQty));
                    const recommendedBaseQty = Math.ceil(neededPacks * convQty);

                    const usedByProducts = Array.from(
                        new Set(
                            (ingredient.recipeItems ?? [])
                                .map((ri) => ri.recipe?.product?.name)
                                .filter((n): n is string => Boolean(n))
                        )
                    );

                    const backupSuppliers = supplierLinks
                        .filter((sl) => sl.supplierId !== activeSupplierLink?.supplierId && isSupplierActive(sl.supplier))
                        .map((sl) => ({
                            supplierId: sl.supplierId,
                            supplierName: sl.supplier.name,
                            isPreferred: sl.isPreferred,
                            leadTimeDays: sl.leadTimeDays,
                            moq: sl.minOrderQuantity,
                            purchasePrice: Number(sl.pricePerBaseUnit)
                        }));

                    const baseOutput = {
                        scanSessionId,
                        triggerType,
                        sourceType: input.sourceType,
                        sourceId: input.sourceId,
                        itemType: 'INGREDIENT' as const,
                        ingredientId: ingredient.id,
                        ingredientName: ingredient.name,
                        productId: ingredient.id,
                        productName: ingredient.name,
                        sku: ingredient.sku,
                        baseUnit: unit,
                        unit,
                        quantity: currentQty,
                        reservedStock: reservedQty,
                        availableStock,
                        minThreshold,
                        safetyStock,
                        recommendedThreshold: targetStock,
                        usedByProducts
                    };

                    const baseInput = {
                        ...baseOutput,
                        note: input.note,
                        avgDailySales: Number(averageDailyConsumption.toFixed(2)),
                        reorderPlanningPeriod: settings.reorderPlanningPeriod,
                        reorderPlanningDays: planningDays,
                        leadTimeDays: activeSupplierLink?.leadTimeDays ?? null,
                        delayBufferDays,
                        reorderPoint,
                        recommendedQty: recommendedBaseQty,
                        recommendedPacks: neededPacks,
                        purchaseUnit: activeSupplierLink?.purchaseUnit ?? unit,
                        conversionQuantity: convQty,
                        backupSuppliers
                    };

                    // a. Check batch expiry (FEFO)
                    for (const batch of positiveBatches) {
                        if (!batch.expirationDate) continue;
                        const expDate = new Date(batch.expirationDate);
                        const daysLeft = Math.ceil((expDate.getTime() - startOfToday.getTime()) / (1000 * 60 * 60 * 24));

                        let warningType = 'SAFE';
                        let actionLabel = 'SCAN_INGREDIENT_SAFE';
                        let reasoning = 'Lô nguyên liệu an toàn.';
                        let title = 'Thông báo lô nguyên liệu';
                        let actionMsg = 'Không cần xử lý';

                        if (daysLeft < 0) {
                            warningType = 'EXPIRED';
                            actionLabel = 'SCAN_INGREDIENT_EXPIRED';
                            reasoning = 'Phát hiện lô nguyên liệu đã hết hạn, cần xuất hủy (Waste).';
                            title = 'Cảnh báo lô nguyên liệu hết hạn';
                            actionMsg = 'Ghi nhận xuất hủy lô hết hạn';
                        } else if (daysLeft <= 3) {
                            warningType = 'CRITICAL_EXPIRY';
                            actionLabel = 'SCAN_INGREDIENT_CRITICAL_EXPIRY';
                            reasoning = 'Phát hiện lô nguyên liệu sắp hết hạn trong ≤ 3 ngày.';
                            title = 'Cảnh báo lô nguyên liệu cực kỳ cận hạn';
                            actionMsg = 'Ưu tiên dùng FEFO hoặc kiểm tra chất lượng';
                        } else if (daysLeft <= 7) {
                            warningType = 'NEAR_EXPIRY';
                            actionLabel = 'SCAN_INGREDIENT_NEAR_EXPIRY';
                            reasoning = 'Phát hiện lô nguyên liệu cận hạn trong ≤ 7 ngày.';
                            title = 'Cảnh báo lô nguyên liệu cận hạn';
                            actionMsg = 'Theo dõi ưu tiên xuất kho FEFO';
                        }

                        if (warningType !== 'SAFE') {
                            ingredientExpiringCount++;
                            const dedupeKey = `batch_expiry_ing_${ingredient.id}_${batch.id}_${warningType}_${startOfToday.toISOString().split('T')[0]}`;
                            const existingLog = prisma.agentLog?.findFirst
                                ? await prisma.agentLog.findFirst({
                                      where: { action: actionLabel, output: { contains: dedupeKey } }
                                  })
                                : null;

                            if (!existingLog) {
                                const message = `AI Agent phát hiện nguyên liệu ${ingredient.name}, lô ${batch.batchCode} ${warningType === 'EXPIRED' ? 'đã hết hạn' : 'sắp hết hạn trong ' + daysLeft + ' ngày'}.`;
                                const log = await agentRepository.createLog({
                                    action: actionLabel,
                                    input: JSON.stringify(baseInput),
                                    output: JSON.stringify({
                                        ...baseOutput,
                                        reason: warningType,
                                        message,
                                        batchId: batch.id,
                                        batchCode: batch.batchCode,
                                        dedupeKey,
                                        notification: {
                                            type: warningType === 'EXPIRED' ? 'error' : 'warning',
                                            title,
                                            description: message,
                                            productName: ingredient.name,
                                            batchCode: batch.batchCode,
                                            quantity: Number(batch.quantityRemaining),
                                            expirationDate: batch.expirationDate,
                                            daysLeft,
                                            action: actionMsg,
                                            actionLabel: 'Xem chi tiết nguyên liệu',
                                            actionUrl: `/admin/ingredients/${ingredient.id}`
                                        }
                                    }),
                                    reasoning,
                                    result: 'WARNING',
                                    fallback_used: false,
                                    reference_type: 'Ingredient',
                                    reference_id: ingredient.id,
                                    creator: userId ? { connect: { id: userId } } : undefined
                                });
                                results.push(toLogDto(log));
                            }
                        }
                    }

                    // b. Stock threshold comparison, including open requests when stock is now safe.
                    const openIngPr = agentRepository.findOpenIngredientPurchaseRequest
                        ? await agentRepository.findOpenIngredientPurchaseRequest(ingredient.id)
                        : null;
                    if (availableStock > reorderPoint && !openIngPr) {
                        const log = await agentRepository.createLog({
                            action: 'SCAN_INGREDIENT_STOCK_OK',
                            input: JSON.stringify(baseInput),
                            output: JSON.stringify({
                                ...baseOutput,
                                skipped: true,
                                reason: 'STOCK_OK',
                                message: `AI Agent đã quét nguyên liệu ${ingredient.name}, tồn kho vẫn an toàn (${availableStock} ${unit}).`
                            }),
                            reasoning: `Tồn kho nguyên liệu ${ingredient.name} vẫn đang ở mức an toàn (${availableStock} ${unit} > điểm đặt hàng ${reorderPoint} ${unit}).`,
                            result: 'STOCK_OK',
                            fallback_used: false,
                            reference_type: 'Ingredient',
                            reference_id: ingredient.id,
                            creator: userId ? { connect: { id: userId } } : undefined
                        });
                        results.push(toLogDto(log));
                        continue;
                    }

                    ingredientLowCount++;

                    // Outstanding POs are conditional supply, not independently verified
                    // delivery or stock. Hold duplicate procurement for ADMIN review.
                    const inboundReview = typeof agentRepository.readIngredientSupplyState === 'function'
                        ? await agentRepository.readIngredientSupplyState(ingredient.id) : undefined;
                    if (inboundReview?.inboundOutstanding && !openIngPr) {
                        const log = await agentRepository.createLog({
                            action: 'SCAN_INGREDIENT_INBOUND_REVIEW', input: JSON.stringify(baseInput),
                            output: JSON.stringify({ ...baseOutput, skipped: true, reason: 'PENDING_INBOUND_SUPPLY',
                                availableStock: inboundReview.available, conditionalInbound: inboundReview.inbound,
                                outstandingBase: inboundReview.inboundOutstanding,
                                revalidatedAt: inboundReview.observedAt,
                                recommendedBaseQuantityBeforeInboundReview: recommendedBaseQty,
                                message: 'Đã có PO đang nhập; cần ADMIN kiểm chứng Supplier và nhu cầu chưa đáp ứng trước khi đặt thêm.' }),
                            reasoning: 'Không tự coi PO đang nhập là tồn kho thực hoặc tự đặt thêm cùng nhu cầu.',
                            result: 'SKIPPED', fallback_used: false,
                            reference_type: 'Ingredient', reference_id: ingredient.id,
                            creator: userId ? { connect: { id: userId } } : undefined
                        });
                        results.push(toLogDto(log));
                        continue;
                    }

                    if (openIngPr) {
                        const requestItems = 'items' in openIngPr ? openIngPr.items : [];
                        let outstandingBase = 0;
                        let requestedBase = 0;
                        let receivedBase = 0;
                        const reviewReasons: string[] = [];
                        for (const item of requestItems) {
                            const snapshot = item.snapshot && typeof item.snapshot === 'object' && !Array.isArray(item.snapshot)
                                ? item.snapshot as Record<string, unknown> : null;
                            const poItems = item.purchaseOrderItems.filter(po =>
                                !['CANCELLED', 'REJECTED', 'RECEIVED', 'COMPLETED'].includes(po.purchaseOrder.status));
                            const snapshotFactor = snapshot?.baseUnit === unit &&
                                Number.isFinite(Number(snapshot?.unitsPerPack)) && Number(snapshot?.unitsPerPack) > 0 &&
                                snapshot?.quantity === item.quantity
                                ? Number(snapshot.unitsPerPack) : null;
                            const poFactor = poItems.length > 0 && poItems.every(po =>
                                po.unit === poItems[0].unit && Number(po.conversionToBase) === Number(poItems[0].conversionToBase))
                                ? Number(poItems[0].conversionToBase) : null;
                            const factor = snapshotFactor ?? poFactor;
                            if (!factor || !Number.isFinite(factor) || factor <= 0 ||
                                (snapshot && snapshot.baseUnit !== unit) ||
                                (poItems.length > 0 && poItems.some(po => Number(po.conversionToBase) !== factor)) ||
                                (poFactor && !snapshotFactor && poItems.reduce((sum, po) => sum + po.quantityOrdered, 0) !== item.quantity)) {
                                reviewReasons.push(`Không xác minh được quy đổi giao dịch ${item.requestId}.`);
                                continue;
                            }
                            const prOutstanding = Math.max(0, item.quantity - item.quantityReceived) * factor;
                            const poOutstanding = poItems.reduce((sum, po) =>
                                sum + Math.max(0, po.quantityOrdered - po.quantityReceived) * factor, 0);
                            if (poItems.length > 0 && Math.abs(prOutstanding - poOutstanding) > 0.001) {
                                reviewReasons.push(`Số lượng PR và PO ${item.requestId} chưa khớp; cần ADMIN kiểm tra.`);
                            }
                            requestedBase += item.quantity * factor;
                            receivedBase += item.quantityReceived * factor;
                            outstandingBase += prOutstanding;
                            // Historical planning dates may be absent or differ from current policy.
                            // An explicit incompatible purpose still requires human review.
                            if (snapshot?.planningPolicy !== 'INGREDIENT_TARGET_STOCK_V1') {
                                reviewReasons.push(`Chưa xác minh được mục đích mua hàng ${item.requestId} phù hợp nhu cầu hiện tại.`);
                            }
                        }
                        if (requestItems.length === 0) reviewReasons.push('Thiếu chi tiết số lượng yêu cầu nhập.');
                        const newDemandBase = Math.max(0, targetStock - availableStock);
                        const verified = reviewReasons.length === 0;
                        const deltaBase = verified ? newDemandBase - outstandingBase : null;
                        const decision = verified ? deltaBase! > 0 ? 'INCREASE' : deltaBase! < 0 ? 'DECREASE' : 'KEEP' : 'ADMIN_REVIEW';
                        const message = !verified
                            ? `Nguyên liệu ${ingredient.name} có yêu cầu nhập đang xử lý. Cần ADMIN đối chiếu chứng cứ giao dịch và nhu cầu hiện tại trước khi điều chỉnh.`
                            : deltaBase! > 0
                                ? `Nguyên liệu ${ingredient.name} đang có yêu cầu nhập ${outstandingBase} ${unit}. Nhu cầu hiện tại là ${newDemandBase} ${unit}. AI Agent đề xuất bổ sung ${deltaBase} ${unit}. Cần quản lý xem xét và xác nhận.`
                                : deltaBase! < 0
                                    ? `Nguyên liệu ${ingredient.name} đang có yêu cầu nhập ${outstandingBase} ${unit}. Nhu cầu hiện tại giảm còn ${newDemandBase} ${unit}. AI Agent đề xuất giảm ${-deltaBase!} ${unit} để tránh nhập dư. Cần quản lý xem xét và xác nhận.`
                                    : `Yêu cầu nhập ${outstandingBase} ${unit} ${ingredient.name} vẫn phù hợp với nhu cầu hiện tại. AI Agent đề xuất giữ nguyên yêu cầu.`;
                        const reasoning = `${message} Agent không tự tạo hoặc sửa yêu cầu nhập. ${reviewReasons.join(' ')}`;
                        const log = await agentRepository.createLog({
                            action: 'SCAN_INGREDIENT_RECONCILE_PURCHASE_REQUEST',
                            input: JSON.stringify(baseInput),
                            output: JSON.stringify({
                                ...baseOutput,
                                skipped: true,
                                reason: 'ACTIVE_PR_EXISTS',
                                purchaseRequestId: openIngPr.id,
                                purchaseRequestStatus: openIngPr.status,
                                purchaseRequestIds: requestItems.map(item => item.requestId),
                                requestedBase, receivedBase, outstandingBase, newDemandBase, deltaBase,
                                rawDeficit, recommendedBaseQty, decision, reviewReasons,
                                requiresAdminApproval: true,
                                message,
                                notification: { type: verified ? 'info' : 'warning',
                                    title: 'Đối chiếu yêu cầu nhập nguyên liệu', description: message,
                                    actionLabel: 'Xem yêu cầu nhập hàng',
                                    actionUrl: `/admin/purchase-requests/${openIngPr.id}` }
                            }),
                            reasoning,
                            result: verified ? 'RECONCILED' : 'ADMIN_REVIEW',
                            fallback_used: true,
                            reference_type: 'Ingredient',
                            reference_id: ingredient.id,
                            creator: userId ? { connect: { id: userId } } : undefined
                        });
                        results.push(toLogDto(log));
                        continue;
                    }

                    if (supplierLinks.length === 0) {
                        const reasoning = `Nguyên liệu "${ingredient.name}" chưa được liên kết với nhà cung cấp.`;
                        const log = await agentRepository.createLog({
                            action: 'SCAN_INGREDIENT_NO_SUPPLIER',
                            input: JSON.stringify(baseInput),
                            output: JSON.stringify({
                                ...baseOutput,
                                skipped: true,
                                reason: 'NO_SUPPLIER',
                                message: `AI Agent phát hiện nguyên liệu ${ingredient.name} dưới ngưỡng nhưng chưa có nhà cung cấp.`,
                                notification: notificationForNoSupplier(ingredient.name)
                            }),
                            reasoning,
                            result: 'NO_SUPPLIER',
                            fallback_used: true,
                            reference_type: 'Ingredient',
                            reference_id: ingredient.id,
                            creator: userId ? { connect: { id: userId } } : undefined
                        });
                        results.push(toLogDto(log));
                        continue;
                    }

                    if (!activeSupplierLink) {
                        const reasoning = `Nhà cung cấp của nguyên liệu "${ingredient.name}" đang bị vô hiệu hóa.`;
                        const log = await agentRepository.createLog({
                            action: 'SCAN_INGREDIENT_INACTIVE_SUPPLIER',
                            input: JSON.stringify(baseInput),
                            output: JSON.stringify({
                                ...baseOutput,
                                skipped: true,
                                reason: 'SUPPLIERS_INACTIVE',
                                message: `AI Agent phát hiện nhà cung cấp của nguyên liệu ${ingredient.name} đang ngừng hoạt động.`,
                                notification: notificationForInactiveSupplier(ingredient.name)
                            }),
                            reasoning,
                            result: 'SKIPPED',
                            fallback_used: true,
                            reference_type: 'Ingredient',
                            reference_id: ingredient.id,
                            creator: userId ? { connect: { id: userId } } : undefined
                        });
                        results.push(toLogDto(log));
                        continue;
                    }

                    // Validate purchase inputs against the shared replenishment contract.
                    replenishmentPlan({
                        supplierId: activeSupplierLink.supplierId,
                        unitCosts: {
                            [ingredient.id]: Number(activeSupplierLink.pricePerBaseUnit || 0).toFixed(4).replace(/\.?0+$/, '') || '0'
                        }
                    });

                    const nearestExpiryBatch = unexpiredBatches.find((b) => Boolean(b.expirationDate)) ?? null;
                    const reasoning = withOptionalText(
                        ingredientReasoningText({
                            ingredient,
                            currentQty,
                            reservedQty,
                            availableStock,
                            minThreshold,
                            averageDailyConsumption,
                            planningPeriod: settings.reorderPlanningPeriod,
                            planningDays,
                            leadTimeDays,
                            bufferDays,
                            usedByProducts,
                            nearestExpiryBatch,
                            supplierName: activeSupplierLink.supplier.name,
                            purchaseUnit: activeSupplierLink.purchaseUnit || unit,
                            conversionQuantity: convQty,
                            neededPacks,
                            recommendedBaseQty
                        }),
                        [
                            availableStock === 0 ? 'Tồn kho nguyên liệu khả dụng đã bằng 0, cần ưu tiên nhập hàng khẩn cấp.' : null,
                            settings.promptPrefix,
                            settings.slogan
                        ]
                    );

                    // LN-09/10/15: re-read authoritative stock and inbound commitments after
                    // analysis, immediately before preparing any proposal. A Supplier PO is
                    // conditional supply, not confirmed stock or an authorization to reorder.
                    const freshSupply = typeof agentRepository.readIngredientSupplyState === 'function'
                        ? await agentRepository.readIngredientSupplyState(ingredient.id) : undefined;
                    const originalBatchFingerprint = (ingredient.batches ?? [])
                        .map(batch => `${batch.id}:${batch.quantityRemaining.toString()}:${batch.qualityStatus ?? 'AVAILABLE'}:${batch.updatedAt?.toISOString() ?? ''}`)
                        .sort().join('|');
                    const stale = freshSupply !== undefined && (!freshSupply ||
                        freshSupply.rowVersion !== ingredient.rowVersion ||
                        freshSupply.movementCursor !== ingredient.movementCursor?.toString() ||
                        freshSupply.batchesFingerprint !== originalBatchFingerprint ||
                        Math.abs(freshSupply.available - availableStock) > 0.0001);
                    if (stale || (freshSupply && freshSupply.inboundOutstanding > 0)) {
                        const risk = stale ? 'STALE_INVENTORY' : 'PENDING_INBOUND_SUPPLY';
                        const log = await agentRepository.createLog({
                            action: 'SCAN_INGREDIENT_REVALIDATION_HOLD',
                            input: JSON.stringify(baseInput),
                            output: JSON.stringify({ ...baseOutput, skipped: true, reason: risk,
                                analysisStartedAt: scanStartedAt.toISOString(),
                                revalidatedAt: freshSupply?.observedAt ?? new Date().toISOString(),
                                snapshotVersion: ingredient.rowVersion,
                                currentVersion: freshSupply?.rowVersion ?? null,
                                currentAvailable: freshSupply?.available ?? null,
                                conditionalInbound: freshSupply?.inbound ?? [],
                                message: stale
                                    ? 'Tồn kho hoặc trạng thái chất lượng đã thay đổi; cần phân tích lại trước khi đề xuất.'
                                    : 'Đã có PO đang nhập nhưng chưa chứng minh giao hàng; yêu cầu ADMIN đối chiếu nhu cầu còn thiếu.' }),
                            reasoning: `Chặn đề xuất tự động do ${risk}; không coi cam kết Supplier là tồn kho chắc chắn.`,
                            result: 'SKIPPED', fallback_used: false,
                            reference_type: 'Ingredient', reference_id: ingredient.id,
                            creator: userId ? { connect: { id: userId } } : undefined
                        });
                        results.push(toLogDto(log));
                        continue;
                    }
                    const planningStartedAt = new Date();
                    const planningEndsAt = new Date(planningStartedAt.getTime() +
                        (planningDays + effectiveLeadTimeDays + bufferDays) * 86400000);
                    const proposal = await agentRepository.proposeIngredientPurchase(
                        ingredient, activeSupplierLink, recommendedBaseQty, reasoning, userId, undefined,
                        { period: settings.reorderPlanningPeriod, days: planningDays,
                            startedAt: planningStartedAt.toISOString(), endsAt: planningEndsAt.toISOString() });
                    createdProposals.push(proposal);
                    ingredientProposalCreatedCount++;
                    const log = await agentRepository.createLog({
                        action: 'SCAN_INGREDIENT_PROPOSE_PURCHASE', input: JSON.stringify(baseInput),
                        output: JSON.stringify({ ...baseOutput, proposalId: proposal.proposalId, version: proposal.version,
                            contentHash: proposal.contentHash, snapshot: proposal.snapshot, reason: 'PROPOSED',
                            message: 'Đã tạo đề xuất nhập nguyên liệu; cần ADMIN duyệt đúng phiên bản tại Backend.' }),
                        reasoning, result: 'RECOMMENDED', fallback_used: true,
                        reference_type: 'AgentPurchaseProposal', reference_id: proposal.proposalId,
                        creator: userId ? { connect: { id: userId } } : undefined
                    });
                    results.push(toLogDto(log));
                } catch (error) {
                    const errorMessage = error instanceof Error ? error.message : String(error);
                    const failureInput = {
                        scanSessionId,
                        triggerType,
                        sourceType: input.sourceType,
                        sourceId: input.sourceId,
                        itemType: 'INGREDIENT',
                        ingredientId: ingredient.id,
                        ingredientName: ingredient.name,
                        productId: ingredient.id,
                        productName: ingredient.name
                    };
                    const failureOutput = {
                        ...failureInput,
                        reason: 'SERVER_ERROR',
                        message: 'AI Agent không thể kiểm tra tồn kho cho nguyên liệu này.',
                        errorMessage,
                        notification: notificationForAgentFailed()
                    };
                    const log = await agentRepository.createLog({
                        action: 'SCAN_INGREDIENT_FAILED',
                        input: JSON.stringify(failureInput),
                        output: JSON.stringify(failureOutput),
                        reasoning: 'AI Agent failed while scanning ingredient.',
                        result: 'FAILED',
                        fallback_used: false,
                        error_message: errorMessage,
                        reference_type: 'Ingredient',
                        reference_id: ingredient.id,
                        creator: userId ? { connect: { id: userId } } : undefined
                    });
                    results.push(toLogDto(log));
                }
            }

            const scanFinishedAt = Date.now();
            const durationMs = scanFinishedAt - scanStartedAtMs;
            const summary = {
                totalProductsScanned: inventories.length,
                productScanned: inventories.length,
                ingredientScanned: ingredients.length,
                ingredientLowCount,
                ingredientExpiringCount,
                ingredientProposalCreatedCount,
                stockOkCount: results.filter(r => r.result === 'STOCK_OK').length,
                warningCount: results.filter(r => r.reason === 'THRESHOLD_REACHED' || r.result === 'WARNING').length,
                atThresholdCount: results.filter(r => r.reason === 'THRESHOLD_REACHED').length,
                lowStockCount: results.filter(r => r.result === 'CREATED_PURCHASE_REQUEST' || r.reason === 'LOW_STOCK' || r.result === 'NO_SUPPLIER').length,
                outOfStockCount: results.filter(r => r.reason === 'OUT_OF_STOCK').length,
                noSupplierCount: results.filter(r => r.result === 'NO_SUPPLIER' || r.reason === 'SUPPLIERS_INACTIVE').length,
                skippedDuplicatePrCount: results.filter(r => r.result === 'SKIPPED_DUPLICATE' || r.reason === 'ACTIVE_PR_EXISTS' || r.reason === 'EXISTING_PR_SUPPLIER_INACTIVE').length,
                purchaseRequestCreatedCount: createdPurchaseRequests.length,
                errorCount: results.filter(r => r.result === 'FAILED').length
            };

            await agentRepository.updateLog(sessionLog.id, {
                result: 'SUCCESS',
                reasoning: 'AI Agent đã quét xong tồn kho.',
                output: JSON.stringify({
                    scanSessionId,
                    triggerType,
                    finishedAt: new Date(scanFinishedAt).toISOString(),
                    durationMs,
                    ...summary
                })
            });


            return { results, createdPurchaseRequests, createdProposals, scanSessionId, sessionStatus: 'SUCCESS', summary };
        } catch (error) {

            if (sessionLog) {
                await agentRepository.updateLog(sessionLog.id, {
                    result: 'FAILED',
                    reasoning: 'SERVER_ERROR',
                    error_message: error instanceof Error ? error.message : String(error),
                    output: JSON.stringify({
                        scanSessionId,
                        failed: true,
                        errorMessage: error instanceof Error ? error.message : String(error)
                    })
                });
            }
            throw error;
        } finally {
            if (syncHeartbeat) clearInterval(syncHeartbeat);
            if (syncLockHeld) {
                await releaseSyncScanLock(scanSessionId).catch(error =>
                    logger.error(`[AgentScan] lock release failed | sessionId=${scanSessionId}`, error));
            }
        }
    },

    async logs(query: AgentLogQuery = {}) {
        const page = normalizePage(query.page);
        const limit = normalizeLimit(query.limit);
        const action = asString(query.action);
        const statusFilter = asString(query.status)?.toUpperCase() as AgentLogStatus | undefined;
        const triggerType = asString(query.triggerType);
        const productId = asString(query.productId) || asString(query.ingredientId);
        const itemTypeFilter = asString(query.itemType)?.toUpperCase();

        const rawLogs = await agentRepository.findLogs({
            ...(asString(query.logId) ? { id: asString(query.logId) } : {}),
            ...(action ? { action } : {}),
            ...(productId
                ? {
                    OR: [
                        { input: { contains: productId } },
                        { output: { contains: productId } },
                        { reference_id: productId }
                    ]
                }
                : {})
        });

        const sessionId = asString(query.scanSessionId);
        const grouped = query.groupByScan === 'true' && !query.logId && !productId && !action &&
            (!sessionId || bulkSessionPattern.test(sessionId));
        const filtered = (grouped ? groupBulkScanLogs(rawLogs) : rawLogs)
            .map(toLogDto)
            .filter((log: ReturnType<typeof toLogDto>) => (statusFilter ? log.status === statusFilter : true))
            .filter((log: ReturnType<typeof toLogDto>) => (triggerType ? log.triggerType === triggerType : true))
            .filter((log: ReturnType<typeof toLogDto>) => (itemTypeFilter ? log.itemType === itemTypeFilter : true))
            .filter((log: ReturnType<typeof toLogDto>) => (productId ? log.productId === productId || log.ingredientId === productId || log.referenceId === productId : true))
            .filter(log => !sessionId || log.scanSessionId === sessionId ||
                bulkSessionPattern.test(sessionId) && childSessionPattern.exec(log.scanSessionId ?? '')?.[1] === sessionId);

        const total = filtered.length;
        const totalPages = Math.max(1, Math.ceil(total / limit));
        const safePage = Math.min(page, totalPages);
        const start = (safePage - 1) * limit;
        const pageLogs = filtered.slice(start, start + limit);
        // Resolve missing display names in two bounded queries, not one query
        // per log, and retain the existing public redaction boundary.
        const ingredientIds = [...new Set(pageLogs.flatMap(log =>
            log.ingredientId && !log.ingredientName ? [log.ingredientId] : []))];
        const productIds = [...new Set(pageLogs.flatMap(log =>
            log.productId && !log.productName && !log.ingredientId ? [log.productId] : []))];
        const prIdsToHydrate = [...new Set(pageLogs.flatMap(log =>
            log.action === 'AGENT_PENDING_PR_CREATED' && log.purchaseRequestId &&
            (!log.purchaseRequestCode || !logFields(log.output)?.itemName)
                ? [log.purchaseRequestId] : []))];
        const [ingredients, products, purchaseRequests] = await Promise.all([
            ingredientIds.length ? prisma.ingredient.findMany({
                where: { id: { in: ingredientIds } }, select: { id: true, name: true }
            }) : [],
            productIds.length ? prisma.product.findMany({
                where: { id: { in: productIds } }, select: { id: true, name: true }
            }) : [],
            prIdsToHydrate.length ? prisma.purchaseRequest.findMany({
                where: { id: { in: prIdsToHydrate } },
                include: {
                    supplier: { select: { id: true, name: true } },
                    items: {
                        include: {
                            product: { select: { id: true, name: true, sku: true } },
                            ingredient: { select: { id: true, name: true, sku: true, baseUnit: true } },
                            inventory: { select: { id: true, unit: true, minThreshold: true } }
                        }
                    }
                }
            }) : []
        ]);
        const ingredientNames = new Map(ingredients.map(row => [row.id, row.name]));
        const productNames = new Map(products.map(row => [row.id, row.name]));
        const prById = new Map(purchaseRequests.map(row => [row.id, row]));

        return {
            logs: pageLogs.map(log => {
                const pr = log.action === 'AGENT_PENDING_PR_CREATED' && log.purchaseRequestId
                    ? prById.get(log.purchaseRequestId) : undefined;
                let enrichedOutput = logFields(log.output);
                let enrichedCode = log.purchaseRequestCode;
                let enrichedProductName = log.productName;
                let enrichedIngredientName = log.ingredientName;
                if (pr) {
                    const firstLine = pr.items[0];
                    const isMulti = pr.items.length > 1;
                    const lineName = isMulti
                        ? `${pr.items.length} mặt hàng`
                        : (firstLine?.product?.name || firstLine?.ingredient?.name || undefined);
                    const lineSku = isMulti ? null : (firstLine?.product?.sku || firstLine?.ingredient?.sku || null);
                    const lineUnit = isMulti ? null : (firstLine?.inventory?.unit || firstLine?.ingredient?.baseUnit || null);
                    const isPrelim = Boolean(pr.supplierHoldReason) || pr.requestNumber.startsWith('AI-PRELIM-');
                    enrichedCode = enrichedCode || pr.requestNumber;
                    if (!isMulti && firstLine?.ingredient?.name && !enrichedIngredientName) enrichedIngredientName = firstLine.ingredient.name;
                    if (lineName && !enrichedProductName) enrichedProductName = lineName;
                    enrichedOutput = {
                        ...(enrichedOutput ?? {}),
                        purchaseRequestId: pr.id,
                        requestNumber: (enrichedOutput?.requestNumber as string | undefined) || pr.requestNumber,
                        status: (enrichedOutput?.status as string | undefined) || pr.status,
                        prMode: (enrichedOutput?.prMode as string | undefined) || (isPrelim ? 'PRELIMINARY' : 'STANDARD'),
                        prType: (enrichedOutput?.prType as string | undefined) || (isPrelim ? 'PR_CREATED_PRELIMINARY' : 'PR_CREATED_STANDARD'),
                        itemCount: (enrichedOutput?.itemCount as number | undefined) ?? pr.items.length,
                        itemName: (enrichedOutput?.itemName as string | undefined) || lineName,
                        ...(lineSku && !enrichedOutput?.sku ? { sku: lineSku } : {}),
                        ...(lineUnit && !enrichedOutput?.unit ? { unit: lineUnit } : {}),
                        ...(firstLine && enrichedOutput?.quantity === undefined ? { quantity: isMulti ? pr.items.reduce((s, i) => s + i.quantity, 0) : firstLine.quantity } : {}),
                        ...(pr.supplierId && !enrichedOutput?.supplierId ? { supplierId: pr.supplierId } : {}),
                        ...(pr.supplier?.name && !enrichedOutput?.supplierName ? { supplierName: pr.supplier.name } : {}),
                        ...(pr.supplierHoldReason && !enrichedOutput?.supplierHoldReason ? { supplierHoldReason: pr.supplierHoldReason } : {}),
                        ...(enrichedOutput?.estimatedTotalCost === undefined ? { estimatedTotalCost: Number(pr.totalAmount) } : {})
                    };
                }
                return sanitizePublicAgentLog({
                    ...log,
                    purchaseRequestCode: enrichedCode,
                    output: enrichedOutput ?? log.output,
                    ingredientName: enrichedIngredientName || (log.ingredientId ? ingredientNames.get(log.ingredientId) : undefined),
                    productName: enrichedProductName || (log.ingredientId ? ingredientNames.get(log.ingredientId) :
                        log.productId ? productNames.get(log.productId) : undefined)
                });
            }),
            pagination: {
                page: safePage,
                limit,
                total,
                totalPages
            }
        };
    },

    async recommendReorder(input: RecommendReorderInput = { force: false }, userId: string) {
        userId = await requireAgentUser(userId);
        const scope: ScanInventoryScope = input.scope || 'ALL';
        const productIds = scope === 'INGREDIENT'
            ? []
            : (input.productIds || await agentRepository.findActiveProductIds());
        const ingredientIds = scope === 'PRODUCT'
            ? []
            : (input.ingredientIds || (agentRepository.findActiveIngredientIds ? await agentRepository.findActiveIngredientIds() : []));

        const recommendations = [];
        const skippedProducts = [];

        for (const id of productIds) {
            try {
                const res = await recommendationService.generateForProduct(id, input.force, userId);
                if (res.skipped && res.skippedProduct) skippedProducts.push(res.skippedProduct);
                if (!res.skipped && res.recommendation) {
                    recommendations.push({
                        logId: res.logId,
                        ...res.recommendation
                    });
                }
            } catch (err) {
                logger.error(`Recommendation failed for product ${id}:`, err);
            }
        }

        if (recommendationService.generateForIngredient) {
            for (const ingId of ingredientIds) {
                try {
                    const res = await recommendationService.generateForIngredient(ingId, input.force, userId);
                    if (res.skipped && res.skippedProduct) skippedProducts.push(res.skippedProduct);
                    if (!res.skipped && res.recommendation) {
                        recommendations.push({
                            logId: res.logId,
                            ...res.recommendation
                        });
                    }
                } catch (err) {
                    logger.error(`Recommendation failed for ingredient ${ingId}:`, err);
                }
            }
        }

        return {
            scannedCount: productIds.length + ingredientIds.length,
            newRecommendationsCount: recommendations.length,
            skippedCount: skippedProducts.length,
            recommendations,
            skippedProducts
        };
    },

    async getRecommendations() {
        const logs = await agentRepository.findLogs({
            action: { in: ['RECOMMEND_REORDER', 'RECOMMEND_REORDER_INGREDIENT'] }
        });
        return logs.map((log) => {
            const output = log.output ? JSON.parse(log.output) : null;
            return {
                logId: log.id,
                itemType: output?.itemType || (log.action === 'RECOMMEND_REORDER_INGREDIENT' ? 'INGREDIENT' : 'PRODUCT'),
                productId: output?.productId || output?.ingredientId || '',
                ingredientId: output?.ingredientId || null,
                productName: output?.productName || output?.ingredientName || '',
                sku: output?.sku || '',
                baseUnit: output?.baseUnit || null,
                currentQuantity: output?.currentQuantity ?? 0,
                minThreshold: output?.minThreshold ?? 0,
                salesVelocity7d: output?.salesVelocity7d ?? 0,
                salesVelocity30d: output?.salesVelocity30d ?? 0,
                recommendedQuantity: output?.recommendedQuantity ?? 0,
                recommendedSupplierId: output?.recommendedSupplierId || '',
                recommendedSupplierName: output?.recommendedSupplierName || '',
                confidence: output?.confidence ?? 0,
                reasoning: log.reasoning,
                emailDraft: output?.emailDraft || '',
                fallbackUsed: log.fallback_used,
                errorMessage: log.error_message,
                createdAt: log.triggered_at,
                createdBy: log.creator?.name || null,
                result: log.result,
                referenceType: log.reference_type,
                referenceId: log.reference_id
            };
        });
    },

    async createPurchaseRequestFromRecommendation(logId: string, userId: string) {
        userId = await requireAgentUser(userId);
        const log = await agentRepository.findRecommendationLog(logId);
        if (!log) throw new AgentHttpError(404, 'Recommendation log not found.');
        if (log.action !== 'RECOMMEND_REORDER' && log.action !== 'RECOMMEND_REORDER_INGREDIENT') {
            throw new AgentHttpError(400, 'Invalid log action type.');
        }
        if (log.result === 'CONVERTED_TO_PR') throw new AgentHttpError(400, 'Recommendation has already been converted to a purchase request.');

        const recommendation = log.output ? JSON.parse(log.output) : null;
        if (!recommendation) throw new AgentHttpError(400, 'Recommendation data is missing.');

        try {
            return await agentRepository.proposeFromRecommendation({
                logId,
                productId: recommendation.productId,
                ingredientId: recommendation.ingredientId,
                supplierId: recommendation.recommendedSupplierId,
                recommendedQuantity: recommendation.recommendedQuantity,
                reasoning: recommendation.reasoning,
                emailDraft: recommendation.emailDraft,
                userId
            });
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Failed to create purchase request.';
            if (message === ACTIVE_PURCHASE_REQUEST_MESSAGE) throw new AgentHttpError(400, ACTIVE_PURCHASE_REQUEST_MESSAGE);
            if (message.includes('Inventory record') || message.includes('Ingredient record')) throw new AgentHttpError(404, message);
            throw error;
        }
    },

    async runScan(triggerType: 'SCHEDULED' | 'MANUAL' = 'SCHEDULED') {
        // Trusted local worker entry point. Never pass a system actor into a user write path.
        requireInternalSecret();
        if (await agentRepository.getSettingValue('ai.enabled') === 'false') {
            return { principal: 'system', triggerType, mode: 'DISABLED', totalChecked: 0,
                lowStockProductIds: [], purchaseWritesBlocked: true };
        }
        const inventories = await agentRepository.findInventories();
        const lowStock = inventories.filter(inventory => inventory.quantity - inventory.reservedStock <= inventory.minThreshold);
        const scanCfg = getScanConfig();
        let graph: { status: string; scans: Array<{ status?: string }> } = { status: 'GRAPH_DISABLED', scans: [] };
        let mode: 'DISABLED' | 'LOG_ONLY' | 'GRAPH_READONLY' | 'GRAPH_AUTO_PENDING_PR' = scanCfg.scheduledScanMode;
        let result: 'SUCCESS' | 'SKIPPED' | 'PARTIAL' | 'FAILED' = 'SUCCESS';
        try {
            if (scanCfg.graphReadOnlyEnabled) {
                const { runScheduledReadOnlyAnalysis } = await import('./restricted-analysis');
                graph = await runScheduledReadOnlyAnalysis(scanCfg);
                if (graph.status === 'DISABLED') {
                    mode = 'DISABLED';
                    result = 'SKIPPED';
                } else if (graph.status === 'GRAPH_DISABLED') {
                    mode = 'LOG_ONLY';
                    result = 'SUCCESS';
                } else if (graph.status === 'SCOPE_LIMIT') {
                    result = 'SKIPPED';
                } else if (graph.status === 'NO_RISK' || graph.status === 'NO_NEW_SHORTAGE' ||
                    graph.status === 'VERIFIED' || graph.status === 'REPLAYED') {
                    result = 'SUCCESS';
                } else {
                    const succeeded = graph.scans.filter(s => s.status === 'SUCCEEDED' || s.status === 'REPLAYED').length;
                    const failed = graph.scans.filter(s => s.status === 'FAILED').length;
                    result = succeeded > 0 ? 'PARTIAL' : failed > 0 ? 'FAILED' : 'SKIPPED';
                }
            }
            const summary = {
                principal: 'system', triggerType, mode,
                totalChecked: inventories.length, lowStockProductIds: lowStock.map(inventory => inventory.productId),
                purchaseWritesBlocked: mode !== 'GRAPH_AUTO_PENDING_PR'
            };
            await agentRepository.createLog({
                action: 'SCAN_INVENTORY', result,
                input: JSON.stringify({ principal: 'system', triggerType, mode }),
                output: JSON.stringify({ ...summary, graphStatus: graph.status, scanCount: graph.scans.length }),
                reasoning: scanCfg.graphReadOnlyEnabled
                    ? `Scheduled graph analysis completed with mode=${mode}, status=${graph.status}.`
                    : 'Read-only stock threshold analysis; graph disabled.',
                fallback_used: false
            });
            return { ...summary, graph };
        } catch (err) {
            await agentRepository.createLog({
                action: 'SCAN_INVENTORY', result: 'FAILED',
                input: JSON.stringify({ principal: 'system', triggerType, mode }),
                output: JSON.stringify({ principal: 'system', triggerType, mode, error: err instanceof Error ? err.message : String(err) }),
                reasoning: 'Scheduled inventory scan failed.',
                error_message: err instanceof Error ? err.message : String(err),
                fallback_used: false
            }).catch(() => {});
            throw err;
        }
    },

    async createLog(data: Parameters<typeof agentRepository.createLog>[0]) {
        return agentRepository.createLog(data);
    }
};
