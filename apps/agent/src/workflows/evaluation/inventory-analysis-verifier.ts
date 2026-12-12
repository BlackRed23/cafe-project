import { createHash } from 'node:crypto';
import type {
    InventoryAnalysisEvidence,
    InventoryAnalysisFinding,
    InventoryAnalysisPurpose,
    InventoryAnalysisRecommendation,
    InventoryAnalysisResult,
    InventoryAnalysisRuleCode,
    InventoryAnalysisSeverity,
    VerificationStatus
} from '@cafe-project/types';

export const INVENTORY_ANALYSIS_VERIFIER_VERSION = 'VERIFIER_V1';

export type CandidateFindingInput = {
    id?: string;
    itemId: string;
    itemName: string;
    itemType: 'PRODUCT' | 'INGREDIENT';
    ruleCode: InventoryAnalysisRuleCode;
    severity: InventoryAnalysisSeverity;
    titleVi: string;
    detailVi: string;
    evidenceRefs: string[];
};

export type CandidateRecommendationInput = {
    id?: string;
    itemId: string;
    itemName: string;
    itemType: 'PRODUCT' | 'INGREDIENT';
    ruleCode: InventoryAnalysisRuleCode;
    actionVi: string;
    rationaleVi: string;
    evidenceRefs: string[];
};

export type FreshnessCheckMap = Record<string, {
    sourceVersion?: string;
    rowVersion?: number | null;
    movementCursor?: string | null;
    fingerprint?: string;
}>;

const PURCHASE_ACTION_PATTERN = /\b(tạo\s*(yêu\s*cầu\s*nhập|pr|po|đơn\s*mua)|create\s*(pr|po|purchase\s*request|purchase\s*order)|submit\s*purchase|tối\s*ưu\s*milp|getPurchaseDraftPlan|createDraftPurchaseRequest)\b/i;

function num(value: unknown): number | null {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) return Number(value);
    return null;
}

function bool(value: unknown): boolean {
    return value === true;
}

function isEvidenceAttested(ev: InventoryAnalysisEvidence): boolean {
    return ev.provenance === 'BACKEND_ATTESTED' &&
        typeof ev.sourceId === 'string' && ev.sourceId.length > 0 &&
        typeof ev.sourceVersion === 'string' && ev.sourceVersion.length > 0 &&
        typeof ev.readAt === 'string' && !Number.isNaN(Date.parse(ev.readAt));
}

function isEvidenceStale(ev: InventoryAnalysisEvidence, freshness?: FreshnessCheckMap): boolean {
    if (!freshness) return false;
    const current = freshness[ev.itemId] ?? freshness[ev.sourceId];
    if (!current) return false;
    if (current.sourceVersion && current.sourceVersion !== ev.sourceVersion) return true;
    if (current.rowVersion !== undefined && ev.rowVersion !== null && current.rowVersion !== ev.rowVersion) return true;
    if (current.movementCursor !== undefined && ev.movementCursor !== null && current.movementCursor !== ev.movementCursor) return true;
    if (current.fingerprint && typeof ev.metrics.fingerprint === 'string' && current.fingerprint !== ev.metrics.fingerprint) return true;
    return false;
}

function verifySemanticRule(
    ruleCode: InventoryAnalysisRuleCode,
    itemEvidence: InventoryAnalysisEvidence[]
): { valid: boolean; reasonVi?: string } {
    const stockEv = itemEvidence.find(e => e.kind === 'PACKAGED_STOCK' || e.kind === 'INGREDIENT_STOCK');
    const batchEv = itemEvidence.find(e => e.kind === 'BATCH_EXPIRY') ?? stockEv;
    const forecastEv = itemEvidence.find(e => e.kind === 'DEMAND_FORECAST') ?? stockEv;
    const recipeEv = itemEvidence.find(e => e.kind === 'RECIPE_PRODUCIBILITY');
    const invalidRecipeEv = itemEvidence.find(e => e.kind === 'INVALID_RECIPE');
    const discrepancyEv = itemEvidence.find(e => e.kind === 'DISCREPANCY') ?? stockEv;

    const available = num(stockEv?.metrics.available);
    const minThreshold = num(stockEv?.metrics.minThreshold);
    const expiredQuantity = num(batchEv?.metrics.expiredQuantity) ?? 0;
    const nearExpiryQuantity = num(batchEv?.metrics.nearExpiryQuantity) ?? 0;
    const qualityHoldQuantity = num(batchEv?.metrics.qualityHoldQuantity) ?? 0;
    const unknownExpiryBatchCount = num(batchEv?.metrics.unknownExpiryBatchCount) ?? 0;
    const dailyRate = num(forecastEv?.metrics.dailyRate) ?? num(forecastEv?.metrics.dailyRate7d) ?? num(stockEv?.metrics.dailyRate7d);
    const coverageDays = num(forecastEv?.metrics.coverageDays) ?? num(stockEv?.metrics.coverageDays);

    switch (ruleCode) {
        case 'OUT_OF_STOCK':
            if (available === null || available !== 0) {
                return { valid: false, reasonVi: `Tồn khả dụng (${available ?? 'N/A'}) khác 0; không đủ căn cứ kết luận hết hàng.` };
            }
            return { valid: true };

        case 'BELOW_THRESHOLD':
            if (available === null || minThreshold === null || minThreshold <= 0 || available <= 0 || available > minThreshold) {
                return { valid: false, reasonVi: `Tồn khả dụng (${available ?? 'N/A'}) không nằm trong khoảng dưới ngưỡng (0 < tồn <= ${minThreshold ?? 'N/A'}).` };
            }
            return { valid: true };

        case 'NEAR_THRESHOLD':
            if (available === null || minThreshold === null || minThreshold <= 0 || available <= minThreshold || available > minThreshold * 1.5) {
                return { valid: false, reasonVi: `Tồn khả dụng (${available ?? 'N/A'}) không nằm trong vùng cảnh báo sắp chạm ngưỡng (${minThreshold ?? 'N/A'} < tồn <= ${minThreshold ? minThreshold * 1.5 : 'N/A'}).` };
            }
            return { valid: true };

        case 'EXPIRED_STOCK':
            if (expiredQuantity <= 0) {
                return { valid: false, reasonVi: 'Không ghi nhận số lượng lô đã hết hạn từ Backend.' };
            }
            return { valid: true };

        case 'NEAR_EXPIRY':
            if (nearExpiryQuantity <= 0) {
                return { valid: false, reasonVi: 'Không ghi nhận số lượng lô cận hạn trong khung cảnh báo từ Backend.' };
            }
            return { valid: true };

        case 'STOCKOUT_RISK': {
            if (available === null) {
                return { valid: false, reasonVi: 'Thiếu số liệu tồn khả dụng đã xác thực để đánh giá nguy cơ hết hàng.' };
            }
            const effectiveRate = dailyRate !== null && dailyRate > 0 ? dailyRate : null;
            const computedCoverage = coverageDays ?? (effectiveRate ? available / effectiveRate : null);
            if (computedCoverage === null || effectiveRate === null) {
                return { valid: false, reasonVi: 'Thiếu dữ liệu tiêu thụ hoặc dự báo hợp lệ để chứng minh tốc độ tiêu hao vượt khả năng đáp ứng.' };
            }
            const withinThresholdDanger = minThreshold !== null && minThreshold > 0 && available <= minThreshold * 1.5;
            if (computedCoverage > 7 && !withinThresholdDanger) {
                return {
                    valid: false,
                    reasonVi: `Tồn khả dụng (${available}) đủ đáp ứng khoảng ${computedCoverage.toFixed(1)} ngày theo tốc độ tiêu thụ (${effectiveRate}/ngày) và cao hơn vùng ngưỡng cảnh báo (${minThreshold ?? 'N/A'}); bác bỏ kết luận nguy cơ thiếu hàng nghiêm trọng.`
                };
            }
            return { valid: true };
        }

        case 'LIMITING_INGREDIENT': {
            const limitingIds = Array.isArray(recipeEv?.metrics.limitingProductIds)
                ? recipeEv.metrics.limitingProductIds
                : Array.isArray(stockEv?.metrics.limitingProductIds)
                    ? stockEv.metrics.limitingProductIds
                    : [];
            if (limitingIds.length === 0) {
                return { valid: false, reasonVi: 'Không có sản phẩm pha chế nào bị giới hạn bởi nguyên liệu này theo SSOT Backend.' };
            }
            return { valid: true };
        }

        case 'AFFECTED_PREPARED_PRODUCT': {
            const affected = Array.isArray(recipeEv?.metrics.affectedProducts)
                ? recipeEv.metrics.affectedProducts
                : Array.isArray(stockEv?.metrics.affectedProducts)
                    ? stockEv.metrics.affectedProducts
                    : [];
            if (affected.length === 0 && !invalidRecipeEv) {
                return { valid: false, reasonVi: 'Không tìm thấy liên kết công thức hiệu lực hoặc lỗi công thức từ Backend.' };
            }
            return { valid: true };
        }

        case 'RECIPE_INVALID':
        case 'RECIPE_MISSING': {
            const reason = invalidRecipeEv?.metrics.saleUnavailableReason ?? recipeEv?.metrics.saleUnavailableReason;
            if (reason !== 'RECIPE_INVALID') {
                return { valid: false, reasonVi: 'Backend không xác nhận trạng thái RECIPE_INVALID cho sản phẩm này.' };
            }
            return { valid: true };
        }

        case 'INVENTORY_DISCREPANCY':
            if (!bool(discrepancyEv?.metrics.discrepancyDetected)) {
                return { valid: false, reasonVi: 'Không có bằng chứng sai lệch giữa tồn tổng, lô hoặc ledger từ Backend.' };
            }
            return { valid: true };

        case 'QUALITY_HOLD':
            if (qualityHoldQuantity <= 0) {
                return { valid: false, reasonVi: 'Không có lô nguyên liệu nào ở trạng thái giữ chất lượng.' };
            }
            return { valid: true };

        case 'UNKNOWN_EXPIRY':
            if (unknownExpiryBatchCount <= 0) {
                return { valid: false, reasonVi: 'Không có lô nào thiếu hạn sử dụng.' };
            }
            return { valid: true };

        case 'SAFE_STOCK':
            if (available === null || (minThreshold !== null && minThreshold > 0 && available <= minThreshold * 1.5) || expiredQuantity > 0 || nearExpiryQuantity > 0) {
                return { valid: false, reasonVi: 'Số liệu thực tế không thỏa điều kiện tồn kho an toàn.' };
            }
            return { valid: true };

        case 'DATA_STALE':
            return { valid: true };
    }
}

export function verifyInventoryAnalysisResult(input: {
    analysisId: string;
    purpose: InventoryAnalysisPurpose;
    graphId: string;
    analyzedAt: string;
    auditRef: string;
    checkpointRef: string;
    evidence: InventoryAnalysisEvidence[];
    candidateFindings: CandidateFindingInput[];
    candidateRecommendations: CandidateRecommendationInput[];
    limitations?: string[];
    freshness?: FreshnessCheckMap;
    summary?: InventoryAnalysisResult['summary'];
}): InventoryAnalysisResult {
    const evidenceMap = new Map<string, InventoryAnalysisEvidence>();
    const limitations = [...(input.limitations ?? [])];
    let anyStale = false;

    for (const ev of input.evidence) {
        if (isEvidenceAttested(ev)) {
            evidenceMap.set(ev.evidenceRef, ev);
            if (isEvidenceStale(ev, input.freshness)) {
                anyStale = true;
            }
        }
    }

    const findings: InventoryAnalysisFinding[] = input.candidateFindings.map((candidate, index) => {
        const id = candidate.id ?? `f_${createHash('sha256').update(`${input.analysisId}:${candidate.itemId}:${candidate.ruleCode}:${index}`).digest('hex').slice(0, 12)}`;
        const linked = candidate.evidenceRefs
            .map(ref => evidenceMap.get(ref))
            .filter((ev): ev is InventoryAnalysisEvidence => Boolean(ev && ev.itemId === candidate.itemId));

        let verificationStatus: VerificationStatus;
        let verificationReasonVi: string | undefined;

        if (linked.length === 0) {
            verificationStatus = 'UNVERIFIED';
            verificationReasonVi = 'Thiếu tham chiếu bằng chứng đã xác thực từ Backend.';
        } else if (linked.some(ev => isEvidenceStale(ev, input.freshness))) {
            anyStale = true;
            verificationStatus = 'STALE';
            verificationReasonVi = 'Dữ liệu nguồn đã thay đổi so với thời điểm đọc bằng chứng.';
        } else {
            const semantic = verifySemanticRule(candidate.ruleCode, linked);
            if (!semantic.valid) {
                verificationStatus = 'UNVERIFIED';
                verificationReasonVi = semantic.reasonVi;
            } else {
                verificationStatus = 'VERIFIED';
            }
        }

        return {
            id,
            itemId: candidate.itemId,
            itemName: candidate.itemName,
            itemType: candidate.itemType,
            ruleCode: candidate.ruleCode,
            severity: candidate.severity,
            titleVi: candidate.titleVi,
            detailVi: candidate.detailVi,
            verificationStatus,
            ...(verificationReasonVi ? { verificationReasonVi } : {}),
            evidenceRefs: linked.map(ev => ev.evidenceRef)
        };
    });

    const recommendations: InventoryAnalysisRecommendation[] = input.candidateRecommendations.map((candidate, index) => {
        const id = candidate.id ?? `r_${createHash('sha256').update(`${input.analysisId}:${candidate.itemId}:${candidate.ruleCode}:${index}`).digest('hex').slice(0, 12)}`;
        const linked = candidate.evidenceRefs
            .map(ref => evidenceMap.get(ref))
            .filter((ev): ev is InventoryAnalysisEvidence => Boolean(ev && ev.itemId === candidate.itemId));

        let verificationStatus: VerificationStatus;
        let verificationReasonVi: string | undefined;

        if (PURCHASE_ACTION_PATTERN.test(`${candidate.actionVi} ${candidate.rationaleVi}`)) {
            verificationStatus = 'UNVERIFIED';
            verificationReasonVi = 'Đề xuất vượt phạm vi phân tích kho (chứa hành động tạo PR/PO hoặc mua hàng bị cấm).';
        } else if (linked.length === 0) {
            verificationStatus = 'UNVERIFIED';
            verificationReasonVi = 'Thiếu tham chiếu bằng chứng đã xác thực từ Backend.';
        } else if (linked.some(ev => isEvidenceStale(ev, input.freshness))) {
            anyStale = true;
            verificationStatus = 'STALE';
            verificationReasonVi = 'Dữ liệu nguồn đã thay đổi; cần chạy lại phân tích.';
        } else {
            const semantic = verifySemanticRule(candidate.ruleCode, linked);
            if (!semantic.valid) {
                verificationStatus = 'UNVERIFIED';
                verificationReasonVi = semantic.reasonVi;
            } else {
                verificationStatus = 'VERIFIED';
            }
        }

        return {
            id,
            itemId: candidate.itemId,
            itemName: candidate.itemName,
            itemType: candidate.itemType,
            ruleCode: candidate.ruleCode,
            actionVi: candidate.actionVi,
            rationaleVi: candidate.rationaleVi,
            verificationStatus,
            ...(verificationReasonVi ? { verificationReasonVi } : {}),
            evidenceRefs: linked.map(ev => ev.evidenceRef)
        };
    });

    const allStatuses: VerificationStatus[] = [
        ...findings.map(f => f.verificationStatus),
        ...recommendations.map(r => r.verificationStatus)
    ];

    let overallStatus: VerificationStatus;
    if (anyStale) {
        overallStatus = 'STALE';
        if (!limitations.some(l => l.includes('thay đổi'))) {
            limitations.push('Một phần dữ liệu nguồn đã thay đổi sau thời điểm đọc; cần phân tích lại để cập nhật.');
        }
    } else if (evidenceMap.size === 0) {
        overallStatus = 'UNVERIFIED';
    } else if (allStatuses.length === 0) {
        overallStatus = 'VERIFIED';
    } else if (allStatuses.every(s => s === 'VERIFIED')) {
        overallStatus = 'VERIFIED';
    } else if (allStatuses.every(s => s === 'UNVERIFIED')) {
        overallStatus = 'UNVERIFIED';
    } else {
        overallStatus = 'PARTIAL';
    }

    return {
        analysisId: input.analysisId,
        purpose: input.purpose,
        scope: input.purpose === 'PACKAGED_INVENTORY_ANALYSIS' ? 'PRODUCT' : 'INGREDIENT',
        graphId: input.graphId,
        analyzedAt: input.analyzedAt,
        verificationStatus: overallStatus,
        findings,
        recommendations,
        evidence: Array.from(evidenceMap.values()),
        limitations: [...new Set(limitations)],
        auditRef: input.auditRef,
        checkpointRef: input.checkpointRef,
        ...(input.summary ? { summary: input.summary } : {})
    };
}
