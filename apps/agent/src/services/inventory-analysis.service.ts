import { createHash } from 'node:crypto';
import { prisma } from '@cafe-project/database';
import type {
    InventoryAnalysisEvidence,
    InventoryAnalysisItemProgress,
    InventoryAnalysisPurpose,
    InventoryAnalysisResult,
    InventoryAnalysisSessionPhase
} from '@cafe-project/types';
import { getScanConfig } from '../config/scan-config';
import { backendReadBaseUrl, fetchBackendRiskJson } from '../integrations/backend/demand-risk';
import { requireInternalSecret } from '../internal-auth';
import { PostgresAgentRepository } from '../repositories/postgres-agent.repository';
import { assertToolAllowedForInventoryAnalysis } from '../tools/selection/inventory-analysis-allowlist';
import { compileAgentLangGraph, graphResult } from '../workflows/orchestration/agent-langgraph';
import {
    INVENTORY_ANALYSIS_VERIFIER_VERSION,
    verifyInventoryAnalysisResult,
    type CandidateFindingInput,
    type CandidateRecommendationInput
} from '../workflows/evaluation/inventory-analysis-verifier';
import type {
    InventoryAnalysisExecutionHandle,
    InventoryAnalysisRequest
} from './inventory-analysis-session';

const CACHE_PREFIX = 'agent.inventory-analysis.cache.';

type PackagedItemSnapshot = {
    itemType: 'PRODUCT';
    productId: string;
    inventoryId: string;
    name: string;
    sku: string;
    unit: string;
    physical: number;
    reserved: number;
    usable: number;
    available: number;
    minThreshold: number;
    expiredQuantity: number;
    nearExpiryQuantity: number;
    batchCount: number;
    usableBatchCount: number;
    canSell: boolean;
    saleUnavailableReason: 'STOCK_UNVERIFIED' | 'OUT_OF_STOCK' | null;
    discrepancyDetected: boolean;
    discrepancyDetails: string[];
    consumed7d: number;
    consumed30d: number;
    dailyRate7d: number;
    dailyRate30d: number;
    coverageDays: number | null;
    forecast: {
        available: boolean;
        method: string;
        validationStatus: string;
        confidence: string;
        selectedWindowDays: number | null;
        dailyRate: number | null;
        observedMovements30d: number;
        observedDays30d: number;
        windows: Array<{
            windowDays: 7 | 14 | 30;
            observedDays: number;
            unknownDays: number;
            observedQuantity: number;
            dailyRate: number | null;
            mae: number | null;
            wape: number | null;
            bias: number | null;
        }>;
        limitationNote?: string;
    };
    prefilterReasons: string[];
    needsLlmAnalysis: boolean;
    sourceId: string;
    sourceVersion: string;
    rowVersion: null;
    movementCursor: null;
    readAt: string;
    provenance: 'BACKEND_ATTESTED';
};

type AffectedProductSnapshot = {
    productId: string;
    productName: string;
    sku: string;
    recipeId: string | null;
    recipeVersion: number | null;
    producibleServings: number;
    canSell: boolean;
    saleUnavailableReason: 'INSUFFICIENT_INGREDIENTS' | 'RECIPE_INVALID' | 'STOCK_UNVERIFIED' | null;
    isLimitingIngredient: boolean;
    requiredBasePerServing: number | null;
    missingIngredients: string[];
};

type PreparedIngredientSnapshot = {
    itemType: 'INGREDIENT';
    ingredientId: string;
    name: string;
    sku: string;
    baseUnit: string;
    physical: number;
    reserved: number;
    usable: number;
    available: number;
    minThreshold: number;
    expiredQuantity: number;
    nearExpiryQuantity: number;
    qualityHoldQuantity: number;
    unknownExpiryBatchCount: number;
    batchCount: number;
    usableBatchCount: number;
    discrepancyDetected: boolean;
    discrepancyDetails: string[];
    consumed7d: number;
    consumed30d: number;
    dailyRate7d: number;
    dailyRate30d: number;
    coverageDays: number | null;
    forecast: PackagedItemSnapshot['forecast'];
    affectedProducts: AffectedProductSnapshot[];
    limitingProductIds: string[];
    prefilterReasons: string[];
    needsLlmAnalysis: boolean;
    sourceId: string;
    sourceVersion: string;
    rowVersion: number;
    movementCursor: string;
    readAt: string;
    provenance: 'BACKEND_ATTESTED';
};

type InvalidRecipeProductSnapshot = {
    itemType: 'PRODUCT';
    productId: string;
    name: string;
    sku: string;
    servingUnit: string;
    producibleServings: 0;
    canSell: false;
    saleUnavailableReason: 'RECIPE_INVALID';
    ruleCode: 'RECIPE_MISSING' | 'RECIPE_INVALID';
    issueDetails: string[];
    sourceId: string;
    sourceVersion: string;
    readAt: string;
    provenance: 'BACKEND_ATTESTED';
};

type CachedAnalysisEntry = {
    fingerprint: string;
    configHash: string;
    savedAt: number;
    result: InventoryAnalysisResult;
};

export function computeAnalysisConfigHash(purpose: InventoryAnalysisPurpose): string {
    const cfg = getScanConfig();
    return createHash('sha256')
        .update(JSON.stringify({
            purpose,
            policyVersion: cfg.analysisPolicyVersion,
            verifierVersion: INVENTORY_ANALYSIS_VERIFIER_VERSION
        }))
        .digest('hex');
}

function cacheKey(purpose: InventoryAnalysisPurpose, itemType: 'PRODUCT' | 'INGREDIENT', itemId: string): string {
    return `${CACHE_PREFIX}${purpose}.${itemType}.${itemId}`;
}

async function tryReuseIsolatedCache(
    purpose: InventoryAnalysisPurpose,
    itemType: 'PRODUCT' | 'INGREDIENT',
    itemId: string,
    fingerprint: string,
    configHash: string
): Promise<InventoryAnalysisResult | null> {
    const cfg = getScanConfig();
    if (cfg.cacheTtlMs <= 0) return null;
    const row = await prisma.systemSetting.findUnique({ where: { key: cacheKey(purpose, itemType, itemId) } });
    if (!row) return null;
    try {
        const parsed = JSON.parse(row.value) as CachedAnalysisEntry;
        if (
            parsed.fingerprint !== fingerprint ||
            parsed.configHash !== configHash ||
            Date.now() - parsed.savedAt > cfg.cacheTtlMs
        ) {
            return null;
        }
        return parsed.result;
    } catch {
        return null;
    }
}

async function saveIsolatedCache(
    purpose: InventoryAnalysisPurpose,
    itemType: 'PRODUCT' | 'INGREDIENT',
    itemId: string,
    fingerprint: string,
    configHash: string,
    result: InventoryAnalysisResult
): Promise<void> {
    if (result.verificationStatus !== 'VERIFIED' && result.verificationStatus !== 'PARTIAL') return;
    const payload: CachedAnalysisEntry = {
        fingerprint,
        configHash,
        savedAt: Date.now(),
        result
    };
    const value = JSON.stringify(payload);
    await prisma.systemSetting.upsert({
        where: { key: cacheKey(purpose, itemType, itemId) },
        create: { key: cacheKey(purpose, itemType, itemId), value },
        update: { value }
    });
}

function buildPackagedDraft(item: PackagedItemSnapshot): {
    evidence: InventoryAnalysisEvidence[];
    candidateFindings: CandidateFindingInput[];
    candidateRecommendations: CandidateRecommendationInput[];
    limitations: string[];
} {
    const stockRef = `ev_stock_${item.productId}`;
    const forecastRef = `ev_forecast_${item.productId}`;
    const evidence: InventoryAnalysisEvidence[] = [
        {
            evidenceRef: stockRef,
            kind: 'PACKAGED_STOCK',
            itemId: item.productId,
            itemName: item.name,
            itemType: 'PRODUCT',
            sourceId: item.sourceId,
            sourceVersion: item.sourceVersion,
            rowVersion: null,
            movementCursor: null,
            readAt: item.readAt,
            provenance: 'BACKEND_ATTESTED',
            metrics: {
                sku: item.sku,
                unit: item.unit,
                physical: item.physical,
                reserved: item.reserved,
                usable: item.usable,
                available: item.available,
                minThreshold: item.minThreshold,
                expiredQuantity: item.expiredQuantity,
                nearExpiryQuantity: item.nearExpiryQuantity,
                batchCount: item.batchCount,
                usableBatchCount: item.usableBatchCount,
                canSell: item.canSell,
                saleUnavailableReason: item.saleUnavailableReason,
                discrepancyDetected: item.discrepancyDetected,
                discrepancyDetails: item.discrepancyDetails,
                consumed7d: item.consumed7d,
                consumed30d: item.consumed30d,
                dailyRate7d: item.dailyRate7d,
                dailyRate30d: item.dailyRate30d,
                coverageDays: item.coverageDays
            }
        },
        {
            evidenceRef: forecastRef,
            kind: 'DEMAND_FORECAST',
            itemId: item.productId,
            itemName: item.name,
            itemType: 'PRODUCT',
            sourceId: item.sourceId,
            sourceVersion: item.sourceVersion,
            rowVersion: null,
            movementCursor: null,
            readAt: item.readAt,
            provenance: 'BACKEND_ATTESTED',
            metrics: {
                method: item.forecast.method,
                validationStatus: item.forecast.validationStatus,
                confidence: item.forecast.confidence,
                selectedWindowDays: item.forecast.selectedWindowDays,
                dailyRate: item.forecast.dailyRate,
                dailyRate7d: item.dailyRate7d,
                coverageDays: item.coverageDays,
                windows: item.forecast.windows
            }
        }
    ];

    const candidateFindings: CandidateFindingInput[] = [];
    const candidateRecommendations: CandidateRecommendationInput[] = [];
    const limitations: string[] = [];
    if (item.forecast.limitationNote) limitations.push(`${item.name}: ${item.forecast.limitationNote}`);

    if (item.discrepancyDetected) {
        candidateFindings.push({
            itemId: item.productId,
            itemName: item.name,
            itemType: 'PRODUCT',
            ruleCode: 'INVENTORY_DISCREPANCY',
            severity: 'CRITICAL',
            titleVi: `${item.name}: Sai lệch dữ liệu tồn kho và lô`,
            detailVi: item.discrepancyDetails.join(' '),
            evidenceRefs: [stockRef]
        });
        candidateRecommendations.push({
            itemId: item.productId,
            itemName: item.name,
            itemType: 'PRODUCT',
            ruleCode: 'INVENTORY_DISCREPANCY',
            actionVi: `Kiểm kê và đối chiếu lại số lượng thực tế từng lô của ${item.name}.`,
            rationaleVi: 'Phát hiện chênh lệch giữa tồn tổng, lượng giữ chỗ và tổng các lô; cần làm sạch số liệu trước khi đánh giá bán hàng.',
            evidenceRefs: [stockRef]
        });
    }

    if (item.available === 0) {
        candidateFindings.push({
            itemId: item.productId,
            itemName: item.name,
            itemType: 'PRODUCT',
            ruleCode: 'OUT_OF_STOCK',
            severity: 'CRITICAL',
            titleVi: `${item.name}: Đã hết tồn kho khả dụng`,
            detailVi: `Tồn khả dụng hiện tại là 0 ${item.unit} (tồn vật lý: ${item.physical}, giữ chỗ: ${item.reserved}, ngưỡng tối thiểu: ${item.minThreshold}). Sản phẩm hiện không thể bán.`,
            evidenceRefs: [stockRef]
        });
        candidateRecommendations.push({
            itemId: item.productId,
            itemName: item.name,
            itemType: 'PRODUCT',
            ruleCode: 'OUT_OF_STOCK',
            actionVi: `Tạm ngừng mở bán hoặc thông báo hết hàng và chuyển bộ phận kho xem xét kế hoạch bổ sung ${item.name}.`,
            rationaleVi: 'Tồn khả dụng bằng 0, không đủ đáp ứng đơn hàng mới.',
            evidenceRefs: [stockRef]
        });
    } else if (item.minThreshold > 0 && item.available <= item.minThreshold) {
        candidateFindings.push({
            itemId: item.productId,
            itemName: item.name,
            itemType: 'PRODUCT',
            ruleCode: 'BELOW_THRESHOLD',
            severity: 'HIGH',
            titleVi: `${item.name}: Tồn kho dưới ngưỡng tối thiểu`,
            detailVi: `Tồn khả dụng còn ${item.available} ${item.unit}, thấp hơn hoặc bằng ngưỡng tối thiểu ${item.minThreshold} ${item.unit}.${item.coverageDays !== null ? ` Ước tính đủ dùng khoảng ${item.coverageDays} ngày.` : ''}`,
            evidenceRefs: [stockRef]
        });
        candidateRecommendations.push({
            itemId: item.productId,
            itemName: item.name,
            itemType: 'PRODUCT',
            ruleCode: 'BELOW_THRESHOLD',
            actionVi: `Theo dõi sát tốc độ bán của ${item.name} và đưa vào danh sách cần rà soát bổ sung tồn kho.`,
            rationaleVi: `Tồn khả dụng (${item.available} ${item.unit}) đã xuống dưới ngưỡng cảnh báo (${item.minThreshold} ${item.unit}).`,
            evidenceRefs: [stockRef]
        });
    } else if (item.minThreshold > 0 && item.available <= item.minThreshold * 1.5) {
        candidateFindings.push({
            itemId: item.productId,
            itemName: item.name,
            itemType: 'PRODUCT',
            ruleCode: 'NEAR_THRESHOLD',
            severity: 'MEDIUM',
            titleVi: `${item.name}: Sắp chạm ngưỡng tối thiểu`,
            detailVi: `Tồn khả dụng hiện còn ${item.available} ${item.unit} (ngưỡng tối thiểu ${item.minThreshold} ${item.unit}).`,
            evidenceRefs: [stockRef]
        });
    }

    if (item.coverageDays !== null && item.coverageDays <= 7 && (item.forecast.dailyRate ?? item.dailyRate7d) > 0) {
        candidateFindings.push({
            itemId: item.productId,
            itemName: item.name,
            itemType: 'PRODUCT',
            ruleCode: 'STOCKOUT_RISK',
            severity: 'HIGH',
            titleVi: `${item.name}: Nguy cơ hết hàng trong ngắn hạn`,
            detailVi: `Với tốc độ tiêu thụ ${(item.forecast.dailyRate ?? item.dailyRate7d).toFixed(2)} ${item.unit}/ngày (${item.forecast.method}), tồn khả dụng ${item.available} ${item.unit} ước tính chỉ đáp ứng khoảng ${item.coverageDays} ngày.`,
            evidenceRefs: [stockRef, forecastRef]
        });
    }

    if (item.expiredQuantity > 0) {
        candidateFindings.push({
            itemId: item.productId,
            itemName: item.name,
            itemType: 'PRODUCT',
            ruleCode: 'EXPIRED_STOCK',
            severity: 'CRITICAL',
            titleVi: `${item.name}: Có lô hàng đã hết hạn sử dụng`,
            detailVi: `Ghi nhận ${item.expiredQuantity} ${item.unit} thuộc các lô đã hết hạn và đã bị loại khỏi tồn khả dụng.`,
            evidenceRefs: [stockRef]
        });
        candidateRecommendations.push({
            itemId: item.productId,
            itemName: item.name,
            itemType: 'PRODUCT',
            ruleCode: 'EXPIRED_STOCK',
            actionVi: `Cách ly và lập biên bản hủy ${item.expiredQuantity} ${item.unit} hàng đã hết hạn của ${item.name}.`,
            rationaleVi: 'Đảm bảo an toàn thực phẩm và tránh nhầm lẫn khi xuất bán.',
            evidenceRefs: [stockRef]
        });
    }

    if (item.nearExpiryQuantity > 0) {
        candidateFindings.push({
            itemId: item.productId,
            itemName: item.name,
            itemType: 'PRODUCT',
            ruleCode: 'NEAR_EXPIRY',
            severity: 'MEDIUM',
            titleVi: `${item.name}: Có lô hàng cận hạn sử dụng (≤ 7 ngày)`,
            detailVi: `Có ${item.nearExpiryQuantity} ${item.unit} sắp hết hạn trong vòng 7 ngày tới.`,
            evidenceRefs: [stockRef]
        });
        candidateRecommendations.push({
            itemId: item.productId,
            itemName: item.name,
            itemType: 'PRODUCT',
            ruleCode: 'NEAR_EXPIRY',
            actionVi: `Ưu tiên xuất bán theo nguyên tắc FEFO đối với các lô cận hạn của ${item.name}.`,
            rationaleVi: `Giảm thiểu rủi ro hủy hàng đối với ${item.nearExpiryQuantity} ${item.unit} sắp hết hạn.`,
            evidenceRefs: [stockRef]
        });
    }

    return { evidence, candidateFindings, candidateRecommendations, limitations };
}

function buildPreparedIngredientDraft(item: PreparedIngredientSnapshot): {
    evidence: InventoryAnalysisEvidence[];
    candidateFindings: CandidateFindingInput[];
    candidateRecommendations: CandidateRecommendationInput[];
    limitations: string[];
} {
    const stockRef = `ev_ing_${item.ingredientId}`;
    const forecastRef = `ev_ing_forecast_${item.ingredientId}`;
    const recipeRef = `ev_ing_recipe_${item.ingredientId}`;
    const evidence: InventoryAnalysisEvidence[] = [
        {
            evidenceRef: stockRef,
            kind: 'INGREDIENT_STOCK',
            itemId: item.ingredientId,
            itemName: item.name,
            itemType: 'INGREDIENT',
            sourceId: item.sourceId,
            sourceVersion: item.sourceVersion,
            rowVersion: item.rowVersion,
            movementCursor: item.movementCursor,
            readAt: item.readAt,
            provenance: 'BACKEND_ATTESTED',
            metrics: {
                sku: item.sku,
                baseUnit: item.baseUnit,
                physical: item.physical,
                reserved: item.reserved,
                usable: item.usable,
                available: item.available,
                minThreshold: item.minThreshold,
                expiredQuantity: item.expiredQuantity,
                nearExpiryQuantity: item.nearExpiryQuantity,
                qualityHoldQuantity: item.qualityHoldQuantity,
                unknownExpiryBatchCount: item.unknownExpiryBatchCount,
                batchCount: item.batchCount,
                usableBatchCount: item.usableBatchCount,
                discrepancyDetected: item.discrepancyDetected,
                discrepancyDetails: item.discrepancyDetails,
                consumed7d: item.consumed7d,
                consumed30d: item.consumed30d,
                dailyRate7d: item.dailyRate7d,
                dailyRate30d: item.dailyRate30d,
                coverageDays: item.coverageDays
            }
        },
        {
            evidenceRef: forecastRef,
            kind: 'DEMAND_FORECAST',
            itemId: item.ingredientId,
            itemName: item.name,
            itemType: 'INGREDIENT',
            sourceId: item.sourceId,
            sourceVersion: item.sourceVersion,
            rowVersion: item.rowVersion,
            movementCursor: item.movementCursor,
            readAt: item.readAt,
            provenance: 'BACKEND_ATTESTED',
            metrics: {
                method: item.forecast.method,
                validationStatus: item.forecast.validationStatus,
                confidence: item.forecast.confidence,
                selectedWindowDays: item.forecast.selectedWindowDays,
                dailyRate: item.forecast.dailyRate,
                dailyRate7d: item.dailyRate7d,
                coverageDays: item.coverageDays,
                windows: item.forecast.windows
            }
        },
        {
            evidenceRef: recipeRef,
            kind: 'RECIPE_PRODUCIBILITY',
            itemId: item.ingredientId,
            itemName: item.name,
            itemType: 'INGREDIENT',
            sourceId: item.sourceId,
            sourceVersion: item.sourceVersion,
            rowVersion: item.rowVersion,
            movementCursor: item.movementCursor,
            readAt: item.readAt,
            provenance: 'BACKEND_ATTESTED',
            metrics: {
                affectedProducts: item.affectedProducts,
                limitingProductIds: item.limitingProductIds
            }
        }
    ];

    const candidateFindings: CandidateFindingInput[] = [];
    const candidateRecommendations: CandidateRecommendationInput[] = [];
    const limitations: string[] = [];
    if (item.forecast.limitationNote) limitations.push(`${item.name}: ${item.forecast.limitationNote}`);

    if (item.discrepancyDetected) {
        candidateFindings.push({
            itemId: item.ingredientId,
            itemName: item.name,
            itemType: 'INGREDIENT',
            ruleCode: 'INVENTORY_DISCREPANCY',
            severity: 'CRITICAL',
            titleVi: `${item.name}: Sai lệch dữ liệu tồn nguyên liệu`,
            detailVi: item.discrepancyDetails.join(' '),
            evidenceRefs: [stockRef]
        });
        candidateRecommendations.push({
            itemId: item.ingredientId,
            itemName: item.name,
            itemType: 'INGREDIENT',
            ruleCode: 'INVENTORY_DISCREPANCY',
            actionVi: `Tiến hành kiểm kê đối chiếu lại các lô nguyên liệu ${item.name}.`,
            rationaleVi: 'Sai lệch số liệu tồn tổng và lô khiến hệ thống không thể xác minh chính xác khả năng pha chế.',
            evidenceRefs: [stockRef]
        });
    }

    if (item.available === 0) {
        candidateFindings.push({
            itemId: item.ingredientId,
            itemName: item.name,
            itemType: 'INGREDIENT',
            ruleCode: 'OUT_OF_STOCK',
            severity: 'CRITICAL',
            titleVi: `${item.name}: Hết nguyên liệu khả dụng`,
            detailVi: `Tồn khả dụng bằng 0 ${item.baseUnit} (tồn vật lý: ${item.physical}, giữ chỗ: ${item.reserved}, ngưỡng: ${item.minThreshold}).`,
            evidenceRefs: [stockRef]
        });
    } else if (item.minThreshold > 0 && item.available <= item.minThreshold) {
        candidateFindings.push({
            itemId: item.ingredientId,
            itemName: item.name,
            itemType: 'INGREDIENT',
            ruleCode: 'BELOW_THRESHOLD',
            severity: 'HIGH',
            titleVi: `${item.name}: Tồn nguyên liệu dưới ngưỡng tối thiểu`,
            detailVi: `Tồn khả dụng còn ${item.available} ${item.baseUnit} (ngưỡng tối thiểu ${item.minThreshold} ${item.baseUnit}).`,
            evidenceRefs: [stockRef]
        });
    } else if (item.minThreshold > 0 && item.available <= item.minThreshold * 1.5) {
        candidateFindings.push({
            itemId: item.ingredientId,
            itemName: item.name,
            itemType: 'INGREDIENT',
            ruleCode: 'NEAR_THRESHOLD',
            severity: 'MEDIUM',
            titleVi: `${item.name}: Nguyên liệu sắp chạm ngưỡng tối thiểu`,
            detailVi: `Tồn khả dụng hiện còn ${item.available} ${item.baseUnit} (ngưỡng tối thiểu ${item.minThreshold} ${item.baseUnit}).`,
            evidenceRefs: [stockRef]
        });
    }

    if (item.limitingProductIds.length > 0) {
        const affectedNames = item.affectedProducts
            .filter(p => item.limitingProductIds.includes(p.productId))
            .map(p => `${p.productName} (còn pha được ${p.producibleServings} phần)`)
            .join(', ');
        candidateFindings.push({
            itemId: item.ingredientId,
            itemName: item.name,
            itemType: 'INGREDIENT',
            ruleCode: 'LIMITING_INGREDIENT',
            severity: 'HIGH',
            titleVi: `${item.name}: Nguyên liệu giới hạn khả năng pha chế`,
            detailVi: `Ảnh hưởng trực tiếp tới ${item.limitingProductIds.length} món pha chế: ${affectedNames}.`,
            evidenceRefs: [stockRef, recipeRef]
        });
        candidateRecommendations.push({
            itemId: item.ingredientId,
            itemName: item.name,
            itemType: 'INGREDIENT',
            ruleCode: 'LIMITING_INGREDIENT',
            actionVi: `Ưu tiên rà soát tồn thực tế nguyên liệu ${item.name} và thông báo quầy pha chế về giới hạn sản lượng các món bị ảnh hưởng.`,
            rationaleVi: `Nguyên liệu này đang giới hạn khả năng pha chế của: ${affectedNames}.`,
            evidenceRefs: [stockRef, recipeRef]
        });
    }

    if (item.coverageDays !== null && item.coverageDays <= 7 && (item.forecast.dailyRate ?? item.dailyRate7d) > 0) {
        candidateFindings.push({
            itemId: item.ingredientId,
            itemName: item.name,
            itemType: 'INGREDIENT',
            ruleCode: 'STOCKOUT_RISK',
            severity: 'HIGH',
            titleVi: `${item.name}: Nguy cơ cạn nguyên liệu trong ngắn hạn`,
            detailVi: `Tốc độ tiêu thụ ${(item.forecast.dailyRate ?? item.dailyRate7d).toFixed(2)} ${item.baseUnit}/ngày; tồn khả dụng ${item.available} ${item.baseUnit} ước tính đáp ứng khoảng ${item.coverageDays} ngày.`,
            evidenceRefs: [stockRef, forecastRef]
        });
    }

    if (item.expiredQuantity > 0) {
        candidateFindings.push({
            itemId: item.ingredientId,
            itemName: item.name,
            itemType: 'INGREDIENT',
            ruleCode: 'EXPIRED_STOCK',
            severity: 'CRITICAL',
            titleVi: `${item.name}: Có lô nguyên liệu hết hạn`,
            detailVi: `Ghi nhận ${item.expiredQuantity} ${item.baseUnit} đã hết hạn và bị loại khỏi khả năng pha chế.`,
            evidenceRefs: [stockRef]
        });
        candidateRecommendations.push({
            itemId: item.ingredientId,
            itemName: item.name,
            itemType: 'INGREDIENT',
            ruleCode: 'EXPIRED_STOCK',
            actionVi: `Cách ly và xử lý hủy ${item.expiredQuantity} ${item.baseUnit} nguyên liệu ${item.name} đã hết hạn.`,
            rationaleVi: 'Loại bỏ nguyên liệu hết hạn để đảm bảo chất lượng pha chế.',
            evidenceRefs: [stockRef]
        });
    }

    if (item.nearExpiryQuantity > 0) {
        candidateFindings.push({
            itemId: item.ingredientId,
            itemName: item.name,
            itemType: 'INGREDIENT',
            ruleCode: 'NEAR_EXPIRY',
            severity: 'MEDIUM',
            titleVi: `${item.name}: Có lô nguyên liệu cận hạn (≤ 7 ngày)`,
            detailVi: `Còn ${item.nearExpiryQuantity} ${item.baseUnit} sắp hết hạn trong 7 ngày tới.`,
            evidenceRefs: [stockRef]
        });
        candidateRecommendations.push({
            itemId: item.ingredientId,
            itemName: item.name,
            itemType: 'INGREDIENT',
            ruleCode: 'NEAR_EXPIRY',
            actionVi: `Áp dụng ưu tiên FEFO sử dụng trước các lô cận hạn của ${item.name} tại quầy pha chế.`,
            rationaleVi: `Hạn chế thất thoát ${item.nearExpiryQuantity} ${item.baseUnit} nguyên liệu cận hạn.`,
            evidenceRefs: [stockRef]
        });
    }

    if (item.qualityHoldQuantity > 0) {
        candidateFindings.push({
            itemId: item.ingredientId,
            itemName: item.name,
            itemType: 'INGREDIENT',
            ruleCode: 'QUALITY_HOLD',
            severity: 'MEDIUM',
            titleVi: `${item.name}: Có lô đang giữ chất lượng`,
            detailVi: `${item.qualityHoldQuantity} ${item.baseUnit} chưa ở trạng thái AVAILABLE nên không được tính vào khả năng pha chế.`,
            evidenceRefs: [stockRef]
        });
    }

    if (item.unknownExpiryBatchCount > 0) {
        candidateFindings.push({
            itemId: item.ingredientId,
            itemName: item.name,
            itemType: 'INGREDIENT',
            ruleCode: 'UNKNOWN_EXPIRY',
            severity: 'LOW',
            titleVi: `${item.name}: Có lô chưa cập nhật hạn sử dụng`,
            detailVi: `Có ${item.unknownExpiryBatchCount} lô nguyên liệu chưa có ngày hết hạn.`,
            evidenceRefs: [stockRef]
        });
    }

    return { evidence, candidateFindings, candidateRecommendations, limitations };
}

function buildInvalidRecipeDraft(item: InvalidRecipeProductSnapshot): {
    evidence: InventoryAnalysisEvidence[];
    candidateFindings: CandidateFindingInput[];
    candidateRecommendations: CandidateRecommendationInput[];
    limitations: string[];
} {
    const evRef = `ev_invalid_recipe_${item.productId}`;
    const evidence: InventoryAnalysisEvidence[] = [{
        evidenceRef: evRef,
        kind: 'INVALID_RECIPE',
        itemId: item.productId,
        itemName: item.name,
        itemType: 'PRODUCT',
        sourceId: item.sourceId,
        sourceVersion: item.sourceVersion,
        rowVersion: null,
        movementCursor: null,
        readAt: item.readAt,
        provenance: 'BACKEND_ATTESTED',
        metrics: {
            sku: item.sku,
            servingUnit: item.servingUnit,
            producibleServings: 0,
            canSell: false,
            saleUnavailableReason: item.saleUnavailableReason,
            issueDetails: item.issueDetails
        }
    }];

    return {
        evidence,
        candidateFindings: [{
            itemId: item.productId,
            itemName: item.name,
            itemType: 'PRODUCT',
            ruleCode: item.ruleCode,
            severity: 'HIGH',
            titleVi: item.ruleCode === 'RECIPE_MISSING'
                ? `${item.name}: Thiếu công thức pha chế đang hiệu lực`
                : `${item.name}: Công thức pha chế không hợp lệ`,
            detailVi: item.issueDetails.join(' '),
            evidenceRefs: [evRef]
        }],
        candidateRecommendations: [{
            itemId: item.productId,
            itemName: item.name,
            itemType: 'PRODUCT',
            ruleCode: item.ruleCode,
            actionVi: `Kiểm tra và cập nhật công thức hiệu lực cho món pha chế ${item.name}.`,
            rationaleVi: 'Món pha chế đang bị đánh dấu không thể bán (RECIPE_INVALID) do thiếu hoặc lỗi công thức hiệu lực.',
            evidenceRefs: [evRef]
        }],
        limitations: []
    };
}

async function runPurposeLangGraphForItem(params: {
    actorId: string;
    purpose: InventoryAnalysisPurpose;
    sessionId: string;
    itemId: string;
    auditRef: string;
    draft: {
        evidence: InventoryAnalysisEvidence[];
        candidateFindings: CandidateFindingInput[];
        candidateRecommendations: CandidateRecommendationInput[];
        limitations: string[];
    };
}): Promise<{ graphId: string; result: InventoryAnalysisResult }> {
    const requestId = `${params.sessionId}_${params.itemId}`;
    const graphId = createHash('sha256')
        .update(JSON.stringify([params.actorId, params.purpose, requestId]))
        .digest('hex');
    const checkpointRef = `agent.workflow.checkpoint.v1.inventory-analysis.run.${graphId}`;
    const repo = await PostgresAgentRepository.forGraph(
        prisma,
        'agent.workflow.checkpoint.v1.inventory-analysis',
        graphId
    );

    const graph = compileAgentLangGraph({
        now: () => Date.now(),
        authorize: async () => true,
        inventory: async () => [],
        recommendations: async () => [],
        plan: async () => { throw new Error('READ_ONLY_INVENTORY_ANALYSIS'); },
        resume: async () => { throw new Error('READ_ONLY_INVENTORY_ANALYSIS'); },
        execute: async () => { throw new Error('READ_ONLY_INVENTORY_ANALYSIS'); },
        inspect: async () => { throw new Error('READ_ONLY_INVENTORY_ANALYSIS'); },
        validate: () => undefined,
        dispatchRead: async (_actor, name) => {
            assertToolAllowedForInventoryAnalysis(params.purpose, name);
            return {
                ok: false,
                error: 'BLOCKED',
                evidence: {
                    tool: name, version: '1.0.0', actorId: params.actorId, mode: 'BACKEND',
                    startedAt: new Date().toISOString(), durationMs: 0, attempts: 0,
                    status: 'FAILED', validated: false, durable: false
                }
            };
        },
        inventoryAnalysis: async () => ({
            evidence: params.draft.evidence,
            candidateFindings: params.draft.candidateFindings,
            candidateRecommendations: params.draft.candidateRecommendations,
            limitations: params.draft.limitations,
            auditRef: params.auditRef,
            checkpointRef
        }),
        checkpoint: async event => {
            await repo.atomic(state => {
                state.graphRuns ??= {};
                const run = state.graphRuns[graphId] ?? {
                    graphId,
                    requestId,
                    actorId: params.actorId,
                    inputHash: graphId,
                    status: 'RUNNING',
                    trace: [],
                    updatedAt: event.at
                };
                run.trace.push(event);
                run.updatedAt = event.at;
                if (event.node === 'audit') run.status = 'SUCCEEDED';
                state.graphRuns[graphId] = run;
            });
        }
    });

    const finalState = await graph.invoke({
        request: {
            requestId,
            actorId: params.actorId,
            prompt: `Read-only inventory analysis (${params.purpose}) for ${params.itemId}`,
            budget: 0,
            mode: 'PLAN',
            purpose: params.purpose
        },
        graphId,
        status: 'RUNNING'
    });
    const out = graphResult(finalState);
    if (!out.inventoryAnalysisResult) {
        throw new Error('INVENTORY_ANALYSIS_RESULT_MISSING');
    }
    return { graphId, result: out.inventoryAnalysisResult };
}

export async function runInventoryAnalysisSession(
    request: InventoryAnalysisRequest,
    handle: InventoryAnalysisExecutionHandle
): Promise<{ phase: InventoryAnalysisSessionPhase; result?: InventoryAnalysisResult; warning?: string }> {
    const purpose = request.purpose;
    const configHash = computeAnalysisConfigHash(purpose);
    const endpoint = purpose === 'PACKAGED_INVENTORY_ANALYSIS'
        ? '/api/agent/internal/inventory-analysis/packaged/snapshot'
        : '/api/agent/internal/inventory-analysis/prepared/snapshot';

    // Server-enforced allowlist assertion before any read
    assertToolAllowedForInventoryAnalysis(
        purpose,
        purpose === 'PACKAGED_INVENTORY_ANALYSIS' ? 'getProductInventoryEvidence' : 'getIngredientAvailability'
    );

    const url = new URL(endpoint, backendReadBaseUrl());
    url.searchParams.set('actorId', handle.actorId);
    const ids = purpose === 'PACKAGED_INVENTORY_ANALYSIS' ? request.productIds : request.ingredientIds;
    if (ids?.length) url.searchParams.set('ids', ids.join(','));

    const rawResponse = await fetchBackendRiskJson(url, requireInternalSecret()) as { data?: unknown };
    const snapshot = rawResponse?.data as {
        capturedAt: string;
        totalChecked: number;
        skippedSafeCount: number;
        items: Array<PackagedItemSnapshot | PreparedIngredientSnapshot>;
        invalidRecipeProducts?: InvalidRecipeProductSnapshot[];
    };

    if (!snapshot || !Array.isArray(snapshot.items)) {
        return { phase: 'FAILED', warning: 'Không đọc được dữ liệu snapshot tồn kho từ Backend.' };
    }

    const invalidRecipeProducts = snapshot.invalidRecipeProducts ?? [];
    const totalCount = snapshot.items.length + invalidRecipeProducts.length;
    await handle.setTotals(totalCount, totalCount, snapshot.skippedSafeCount);

    const allEvidence: InventoryAnalysisEvidence[] = [];
    const allFindings: InventoryAnalysisResult['findings'] = [];
    const allRecommendations: InventoryAnalysisResult['recommendations'] = [];
    const allLimitations: string[] = [];
    let failedCount = 0;
    let analyzedCount = 0;
    const affectedPreparedProductIds = new Set<string>();

    // 1. Record safe-stock items (Backend checked, ZERO LLM calls)
    for (const item of snapshot.items) {
        const itemId = item.itemType === 'PRODUCT' ? item.productId : item.ingredientId;
        if (!item.needsLlmAnalysis) {
            const key = `${item.itemType}:${itemId}`;
            if (!handle.existingItems[key]) {
                const progress: InventoryAnalysisItemProgress = {
                    itemId,
                    itemName: item.name,
                    itemType: item.itemType,
                    state: 'SKIPPED_SAFE',
                    verificationStatus: 'VERIFIED',
                    attempts: 0,
                    fingerprint: item.sourceVersion,
                    configHash
                };
                await handle.persistItem(progress);
            }
            continue;
        }

        if (item.itemType === 'INGREDIENT') {
            for (const p of item.affectedProducts) {
                if (!p.canSell || p.isLimitingIngredient) affectedPreparedProductIds.add(p.productId);
            }
        }

        const key = `${item.itemType}:${itemId}`;
        const prior = handle.existingItems[key];
        if (prior && (prior.progress.state === 'SUCCEEDED' || prior.progress.state === 'REUSED') && prior.itemResult) {
            analyzedCount++;
            allEvidence.push(...prior.itemResult.evidence);
            allFindings.push(...prior.itemResult.findings);
            allRecommendations.push(...prior.itemResult.recommendations);
            allLimitations.push(...prior.itemResult.limitations);
            continue;
        }

        try {
            const cached = await tryReuseIsolatedCache(purpose, item.itemType, itemId, item.sourceVersion, configHash);
            if (cached) {
                analyzedCount++;
                const progress: InventoryAnalysisItemProgress = {
                    itemId,
                    itemName: item.name,
                    itemType: item.itemType,
                    state: 'REUSED',
                    verificationStatus: cached.verificationStatus,
                    graphId: cached.graphId,
                    reused: true,
                    attempts: 0,
                    fingerprint: item.sourceVersion,
                    configHash
                };
                await handle.persistItem(progress, cached);
                allEvidence.push(...cached.evidence);
                allFindings.push(...cached.findings);
                allRecommendations.push(...cached.recommendations);
                allLimitations.push(...cached.limitations);
                continue;
            }

            const draft = item.itemType === 'PRODUCT'
                ? buildPackagedDraft(item)
                : buildPreparedIngredientDraft(item);

            const { graphId, result } = await runPurposeLangGraphForItem({
                actorId: handle.actorId,
                purpose,
                sessionId: handle.sessionId,
                itemId,
                auditRef: handle.logId,
                draft
            });

            await saveIsolatedCache(purpose, item.itemType, itemId, item.sourceVersion, configHash, result);
            analyzedCount++;

            const progress: InventoryAnalysisItemProgress = {
                itemId,
                itemName: item.name,
                itemType: item.itemType,
                state: 'SUCCEEDED',
                verificationStatus: result.verificationStatus,
                graphId,
                reused: false,
                attempts: 1,
                fingerprint: item.sourceVersion,
                configHash
            };
            await handle.persistItem(progress, result);
            allEvidence.push(...result.evidence);
            allFindings.push(...result.findings);
            allRecommendations.push(...result.recommendations);
            allLimitations.push(...result.limitations);
        } catch (error) {
            failedCount++;
            const message = error instanceof Error ? error.message : 'ANALYSIS_ITEM_FAILED';
            const progress: InventoryAnalysisItemProgress = {
                itemId,
                itemName: item.name,
                itemType: item.itemType,
                state: 'FAILED',
                verificationStatus: 'UNVERIFIED',
                attempts: 1,
                errorCode: 'ANALYSIS_ITEM_FAILED',
                errorMessage: message,
                fingerprint: item.sourceVersion,
                configHash
            };
            await handle.persistItem(progress);
        }
    }

    // 2. Always analyze invalid/missing-recipe prepared products (never skipped!)
    for (const invalidProd of invalidRecipeProducts) {
        affectedPreparedProductIds.add(invalidProd.productId);
        const key = `PRODUCT:${invalidProd.productId}`;
        const prior = handle.existingItems[key];
        if (prior && (prior.progress.state === 'SUCCEEDED' || prior.progress.state === 'REUSED') && prior.itemResult) {
            analyzedCount++;
            allEvidence.push(...prior.itemResult.evidence);
            allFindings.push(...prior.itemResult.findings);
            allRecommendations.push(...prior.itemResult.recommendations);
            continue;
        }
        try {
            const draft = buildInvalidRecipeDraft(invalidProd);
            const { graphId, result } = await runPurposeLangGraphForItem({
                actorId: handle.actorId,
                purpose,
                sessionId: handle.sessionId,
                itemId: invalidProd.productId,
                auditRef: handle.logId,
                draft
            });
            analyzedCount++;
            await handle.persistItem({
                itemId: invalidProd.productId,
                itemName: invalidProd.name,
                itemType: 'PRODUCT',
                state: 'SUCCEEDED',
                verificationStatus: result.verificationStatus,
                graphId,
                reused: false,
                attempts: 1,
                fingerprint: invalidProd.sourceVersion,
                configHash
            }, result);
            allEvidence.push(...result.evidence);
            allFindings.push(...result.findings);
            allRecommendations.push(...result.recommendations);
        } catch (error) {
            failedCount++;
            await handle.persistItem({
                itemId: invalidProd.productId,
                itemName: invalidProd.name,
                itemType: 'PRODUCT',
                state: 'FAILED',
                verificationStatus: 'UNVERIFIED',
                attempts: 1,
                errorCode: 'RECIPE_ANALYSIS_FAILED',
                errorMessage: error instanceof Error ? error.message : 'RECIPE_ANALYSIS_FAILED',
                fingerprint: invalidProd.sourceVersion,
                configHash
            });
        }
    }

    const sessionGraphId = createHash('sha256')
        .update(JSON.stringify([handle.actorId, purpose, handle.sessionId]))
        .digest('hex');

    // Final deterministic roll-up verification
    const aggregated = verifyInventoryAnalysisResult({
        analysisId: handle.sessionId,
        purpose,
        graphId: sessionGraphId,
        analyzedAt: new Date().toISOString(),
        auditRef: handle.logId,
        checkpointRef: `agent.workflow.checkpoint.v1.inventory-analysis.session.${handle.sessionId}`,
        evidence: allEvidence,
        candidateFindings: allFindings.map(f => ({
            id: f.id,
            itemId: f.itemId,
            itemName: f.itemName,
            itemType: f.itemType,
            ruleCode: f.ruleCode,
            severity: f.severity,
            titleVi: f.titleVi,
            detailVi: f.detailVi,
            evidenceRefs: f.evidenceRefs
        })),
        candidateRecommendations: allRecommendations.map(r => ({
            id: r.id,
            itemId: r.itemId,
            itemName: r.itemName,
            itemType: r.itemType,
            ruleCode: r.ruleCode,
            actionVi: r.actionVi,
            rationaleVi: r.rationaleVi,
            evidenceRefs: r.evidenceRefs
        })),
        limitations: allLimitations,
        summary: {
            totalChecked: totalCount,
            skippedSafe: snapshot.skippedSafeCount,
            analyzed: analyzedCount,
            failed: failedCount,
            invalidRecipeProducts: invalidRecipeProducts.length,
            affectedPreparedProducts: affectedPreparedProductIds.size
        }
    });

    // When all items are safe (no risky items to analyze), mark overall status VERIFIED
    if (allEvidence.length === 0 && failedCount === 0 && snapshot.skippedSafeCount === totalCount) {
        aggregated.verificationStatus = 'VERIFIED';
    }

    const phase: InventoryAnalysisSessionPhase = failedCount > 0 ? 'PARTIAL' : 'COMPLETED';
    return {
        phase,
        result: aggregated,
        ...(failedCount > 0 ? { warning: `Có ${failedCount} mặt hàng phân tích thất bại. Bạn có thể bấm "Thử lại mặt hàng thất bại".` } : {})
    };
}
