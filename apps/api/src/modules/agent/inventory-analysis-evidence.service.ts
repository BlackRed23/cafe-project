import { createHash } from 'node:crypto';
import {
    Prisma,
    prisma,
    packagedStockBalance,
    readDemandForecast,
    readVerifiedDemandLedger,
    consumedLedgerQuantity,
    demandWindow,
    type ForecastResult
} from '@cafe-project/database';
import { isIngredientBatchUsable } from '../../common/ingredient-batch-availability';
import { roundQty3 } from '../../common/ingredient-cost.utils';
import { assessLotEvidence, projectBusinessDayDemand } from './ingredient-demand-risk';

const DAY_MS = 86_400_000;
const NEAR_EXPIRY_DAYS = 7;

export type InventoryPrefilterReason =
    | 'SAFE_STOCK'
    | 'OUT_OF_STOCK'
    | 'BELOW_THRESHOLD'
    | 'NEAR_THRESHOLD'
    | 'EXPIRED_STOCK'
    | 'NEAR_EXPIRY'
    | 'QUALITY_HOLD'
    | 'UNKNOWN_EXPIRY'
    | 'INVENTORY_DISCREPANCY'
    | 'LIMITING_INGREDIENT'
    | 'RECIPE_INVALID'
    | 'RECIPE_MISSING';

export type ForecastWindowEvidence = {
    windowDays: 7 | 14 | 30;
    observedDays: number;
    unknownDays: number;
    observedQuantity: number;
    dailyRate: number | null;
    mae: number | null;
    wape: number | null;
    bias: number | null;
};

export type NormalizedForecastEvidence = {
    available: boolean;
    method: string;
    validationStatus: string;
    confidence: string;
    selectedWindowDays: number | null;
    dailyRate: number | null;
    observedMovements30d: number;
    observedDays30d: number;
    windows: ForecastWindowEvidence[];
    limitationNote?: string;
};

export type PackagedItemEvidenceSnapshot = {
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
    forecast: NormalizedForecastEvidence;
    prefilterReasons: InventoryPrefilterReason[];
    needsLlmAnalysis: boolean;
    sourceId: string;
    sourceVersion: string;
    rowVersion: null;
    movementCursor: null;
    readAt: string;
    provenance: 'BACKEND_ATTESTED';
};

export type AffectedPreparedProductEvidence = {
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

export type PreparedIngredientEvidenceSnapshot = {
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
    forecast: NormalizedForecastEvidence;
    affectedProducts: AffectedPreparedProductEvidence[];
    limitingProductIds: string[];
    prefilterReasons: InventoryPrefilterReason[];
    needsLlmAnalysis: boolean;
    sourceId: string;
    sourceVersion: string;
    rowVersion: number;
    movementCursor: string;
    readAt: string;
    provenance: 'BACKEND_ATTESTED';
};

export type InvalidRecipeProductSnapshot = {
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

function normalizeForecast(forecast: ForecastResult | null, fallbackError?: string): NormalizedForecastEvidence {
    if (!forecast) {
        return {
            available: false,
            method: 'BUSINESS_DAY_SMA_V1',
            validationStatus: 'UNAVAILABLE',
            confidence: 'LOW',
            selectedWindowDays: null,
            dailyRate: null,
            observedMovements30d: 0,
            observedDays30d: 0,
            windows: [],
            limitationNote: fallbackError ?? 'Chưa đủ lịch sử tiêu thụ hợp lệ để tạo dự báo.'
        };
    }
    const windows: ForecastWindowEvidence[] = forecast.candidates.map(c => ({
        windowDays: c.windowDays,
        observedDays: c.observedDays,
        unknownDays: c.unknownDays,
        observedQuantity: Number(c.observedQuantity.toFixed(3)),
        dailyRate: c.dailyRate === null ? null : Number(c.dailyRate.toFixed(3)),
        mae: c.metrics.mae === null ? null : Number(c.metrics.mae.toFixed(3)),
        wape: c.metrics.wape === null ? null : Number(c.metrics.wape.toFixed(4)),
        bias: c.metrics.bias === null ? null : Number(c.metrics.bias.toFixed(3))
    }));
    const valid = forecast.validationStatus === 'VALIDATED_ON_OBSERVED_USAGE' && forecast.dailyRate !== null;
    return {
        available: valid,
        method: forecast.version,
        validationStatus: forecast.validationStatus,
        confidence: forecast.confidence,
        selectedWindowDays: forecast.selectedWindowDays,
        dailyRate: forecast.dailyRate === null ? null : Number(forecast.dailyRate.toFixed(3)),
        observedMovements30d: forecast.observedMovements30d,
        observedDays30d: forecast.observedDays30d,
        windows,
        ...(valid ? {} : {
            limitationNote: `Dự báo tiêu thụ chưa đủ độ tin cậy (${forecast.validationStatus}; số ngày quan sát 30d: ${forecast.observedDays30d}).`
        })
    };
}

function sha256(value: unknown): string {
    return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

/**
 * Pure read-only SSOT snapshot for PACKAGED_INVENTORY_ANALYSIS.
 * Reuses packagedStockBalance (same SSOT as product.service.ts:94-103) and
 * existing demand forecast/ledger readers. Never queries or calls purchasing modules.
 */
export async function readPackagedInventoryAnalysisSnapshot(productIds?: string[]) {
    const now = new Date();
    const readAt = now.toISOString();
    const { windowStart: since7d } = demandWindow(now, 7);
    const { windowStart: since30d, windowEnd } = demandWindow(now, 30);

    const inventories = await prisma.inventory.findMany({
        where: {
            ...(productIds?.length ? { productId: { in: productIds } } : {}),
            product: { isActive: true, requiresRecipe: false, deletedAt: null, pendingDeleteUntil: null }
        },
        include: {
            product: { select: { id: true, name: true, sku: true, servingUnit: true } },
            batches: { orderBy: [{ expirationDate: 'asc' }, { id: 'asc' }] }
        },
        orderBy: { productId: 'asc' }
    });

    const items: PackagedItemEvidenceSnapshot[] = [];

    for (const inv of inventories) {
        const balance = packagedStockBalance(inv, now);
        const physical = inv.quantity;
        const reserved = inv.reservedStock;
        const minThreshold = inv.minThreshold;
        const lotTotal = inv.batches.reduce((sum, b) => sum + b.quantity, 0);
        const expiredQuantity = inv.batches
            .filter(b => b.quantity > 0 && b.expirationDate.getTime() <= now.getTime())
            .reduce((sum, b) => sum + b.quantity, 0);
        const nearExpiryQuantity = inv.batches
            .filter(b => b.quantity > 0 && b.expirationDate.getTime() > now.getTime() &&
                b.expirationDate.getTime() <= now.getTime() + NEAR_EXPIRY_DAYS * DAY_MS)
            .reduce((sum, b) => sum + b.quantity, 0);
        const usableBatchCount = inv.batches.filter(b => b.quantity > 0 && b.expirationDate.getTime() > now.getTime()).length;
        const available = balance.valid ? balance.available : 0;
        const usable = balance.valid ? balance.eligible : 0;

        const discrepancyDetails: string[] = [];
        if (!balance.valid) {
            if (lotTotal !== physical) discrepancyDetails.push(`Tổng các lô (${lotTotal}) không khớp tồn vật lý (${physical}).`);
            if (reserved < 0 || reserved > physical) discrepancyDetails.push(`Lượng giữ chỗ (${reserved}) vượt quá hoặc không hợp lệ so với tồn vật lý (${physical}).`);
            if (inv.batches.some(b => b.quantity < 0)) discrepancyDetails.push('Phát hiện lô có số lượng âm.');
            if (discrepancyDetails.length === 0) discrepancyDetails.push('Số liệu tồn kho và lô không nhất quán.');
        }
        const discrepancyDetected = discrepancyDetails.length > 0;
        const saleUnavailableReason: 'STOCK_UNVERIFIED' | 'OUT_OF_STOCK' | null =
            discrepancyDetected ? 'STOCK_UNVERIFIED' : available <= 0 ? 'OUT_OF_STOCK' : null;
        const canSell = saleUnavailableReason === null && available > 0;

        let consumed7d = 0;
        let consumed30d = 0;
        let forecast: NormalizedForecastEvidence;
        try {
            const { movements, rawForecast } = await prisma.$transaction(async tx => ({
                movements: await readVerifiedDemandLedger(tx, 'PRODUCT', inv.productId, since30d, windowEnd),
                rawForecast: await readDemandForecast(tx, 'PRODUCT', inv.productId, now)
            }), { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 5000 });
            consumed7d = Number(consumedLedgerQuantity(movements.filter(m => m.createdAt >= since7d)).toNumber().toFixed(3));
            consumed30d = Number(consumedLedgerQuantity(movements).toNumber().toFixed(3));
            forecast = normalizeForecast(rawForecast);
        } catch {
            forecast = normalizeForecast(null, 'Không thể xác minh lịch sử tiêu thụ hoặc dự báo cho sản phẩm này.');
        }

        const dailyRate7d = Number((consumed7d / 7).toFixed(3));
        const dailyRate30d = Number((consumed30d / 30).toFixed(3));
        const effectiveDailyRate = forecast.dailyRate ?? (dailyRate7d > 0 ? dailyRate7d : null);
        const coverageDays = effectiveDailyRate && effectiveDailyRate > 0
            ? Number((available / effectiveDailyRate).toFixed(2))
            : null;

        const prefilterReasons: InventoryPrefilterReason[] = [];
        if (discrepancyDetected) prefilterReasons.push('INVENTORY_DISCREPANCY');
        if (available <= 0) prefilterReasons.push('OUT_OF_STOCK');
        else if (minThreshold > 0 && available <= minThreshold) prefilterReasons.push('BELOW_THRESHOLD');
        else if (minThreshold > 0 && available <= minThreshold * 1.5) prefilterReasons.push('NEAR_THRESHOLD');
        if (expiredQuantity > 0) prefilterReasons.push('EXPIRED_STOCK');
        if (nearExpiryQuantity > 0) prefilterReasons.push('NEAR_EXPIRY');

        const needsLlmAnalysis = prefilterReasons.length > 0;
        if (!needsLlmAnalysis) prefilterReasons.push('SAFE_STOCK');

        const versionSeed = {
            productId: inv.productId,
            inventoryId: inv.id,
            physical,
            reserved,
            usable,
            available,
            minThreshold,
            expiredQuantity,
            nearExpiryQuantity,
            batches: inv.batches.map(b => [b.id, b.quantity, b.expirationDate.toISOString()]),
            consumed30d
        };

        items.push({
            itemType: 'PRODUCT',
            productId: inv.productId,
            inventoryId: inv.id,
            name: inv.product.name,
            sku: inv.product.sku,
            unit: inv.unit,
            physical,
            reserved,
            usable,
            available,
            minThreshold,
            expiredQuantity,
            nearExpiryQuantity,
            batchCount: inv.batches.length,
            usableBatchCount,
            canSell,
            saleUnavailableReason,
            discrepancyDetected,
            discrepancyDetails,
            consumed7d,
            consumed30d,
            dailyRate7d,
            dailyRate30d,
            coverageDays,
            forecast,
            prefilterReasons,
            needsLlmAnalysis,
            sourceId: `inventory:${inv.id}`,
            sourceVersion: sha256(versionSeed),
            rowVersion: null,
            movementCursor: null,
            readAt,
            provenance: 'BACKEND_ATTESTED'
        });
    }

    return {
        purpose: 'PACKAGED_INVENTORY_ANALYSIS' as const,
        scope: 'PRODUCT' as const,
        capturedAt: readAt,
        totalChecked: items.length,
        skippedSafeCount: items.filter(i => !i.needsLlmAnalysis).length,
        needsAnalysisCount: items.filter(i => i.needsLlmAnalysis).length,
        items
    };
}

/**
 * Pure read-only SSOT snapshot for PREPARED_INVENTORY_ANALYSIS.
 * Reuses exact producibility formula from product.service.ts:57-93,
 * assessLotEvidence / projectBusinessDayDemand from ingredient-demand-risk.ts,
 * and checks ALL active prepared products for missing/invalid active recipes.
 * Never queries or calls purchasing modules.
 */
export async function readPreparedInventoryAnalysisSnapshot(ingredientIds?: string[]) {
    const now = new Date();
    const readAt = now.toISOString();
    const { windowStart: since7d } = demandWindow(now, 7);
    const { windowStart: since30d, windowEnd } = demandWindow(now, 30);

    const [ingredients, preparedProducts] = await Promise.all([
        prisma.ingredient.findMany({
            where: {
                ...(ingredientIds?.length ? { id: { in: ingredientIds } } : {}),
                isActive: true,
                deletedAt: null
            },
            include: {
                batches: { orderBy: [{ expirationDate: 'asc' }, { id: 'asc' }] }
            },
            orderBy: { id: 'asc' }
        }),
        prisma.product.findMany({
            where: {
                isActive: true,
                requiresRecipe: true,
                deletedAt: null,
                pendingDeleteUntil: null
            },
            include: {
                recipes: {
                    where: { isActive: true },
                    include: {
                        ingredients: {
                            include: {
                                ingredient: {
                                    include: { batches: true }
                                }
                            }
                        }
                    }
                }
            },
            orderBy: { id: 'asc' }
        })
    ]);

    // 1. Evaluate every prepared product using exact SSOT logic from product.service.ts:59-93
    const invalidRecipeProducts: InvalidRecipeProductSnapshot[] = [];
    const affectedByIngredient = new Map<string, AffectedPreparedProductEvidence[]>();

    for (const product of preparedProducts) {
        const recipes = product.recipes ?? [];
        const recipe = recipes[0];
        const issueDetails: string[] = [];

        if (recipes.length === 0) {
            issueDetails.push('Sản phẩm pha chế chưa có công thức đang hiệu lực.');
        } else if (recipes.length > 1) {
            issueDetails.push(`Sản phẩm có ${recipes.length} công thức đang hoạt động cùng lúc (mơ hồ).`);
        } else if (recipe) {
            if (!recipe.isActive) issueDetails.push('Công thức chưa được kích hoạt.');
            if (recipe.effectiveFrom > now) issueDetails.push('Công thức chưa đến ngày hiệu lực.');
            if (recipe.effectiveTo !== null && recipe.effectiveTo <= now) issueDetails.push('Công thức đã hết hạn hiệu lực.');
            if (!recipe.yieldQuantity.gt(0)) issueDetails.push('Sản lượng công thức (yieldQuantity) phải lớn hơn 0.');
            if (!recipe.ingredients.some(item => !item.isOptional)) {
                issueDetails.push('Công thức không có nguyên liệu bắt buộc nào.');
            }
            for (const item of recipe.ingredients) {
                if (!item.ingredient.isActive || item.ingredient.deletedAt !== null) {
                    issueDetails.push(`Nguyên liệu "${item.ingredient.name}" trong công thức đã ngừng hoạt động.`);
                }
                if (!item.quantityBase.gt(0) || (!item.isOptional && !roundQty3(item.quantityBase.div(recipe.yieldQuantity)).gt(0))) {
                    issueDetails.push(`Định lượng nguyên liệu "${item.ingredient.name}" không hợp lệ.`);
                }
            }
        }

        if (issueDetails.length > 0 || !recipe) {
            const ruleCode: 'RECIPE_MISSING' | 'RECIPE_INVALID' = recipes.length === 0 ? 'RECIPE_MISSING' : 'RECIPE_INVALID';
            invalidRecipeProducts.push({
                itemType: 'PRODUCT',
                productId: product.id,
                name: product.name,
                sku: product.sku,
                servingUnit: product.servingUnit || 'Ly',
                producibleServings: 0,
                canSell: false,
                saleUnavailableReason: 'RECIPE_INVALID',
                ruleCode,
                issueDetails,
                sourceId: `product:${product.id}`,
                sourceVersion: sha256({ productId: product.id, ruleCode, issueDetails, recipeCount: recipes.length }),
                readAt,
                provenance: 'BACKEND_ATTESTED'
            });
            continue;
        }

        // Valid active recipe -> compute exact producibility per product.service.ts:72-92
        let servings = Number.MAX_SAFE_INTEGER;
        let saleUnavailableReason: 'INSUFFICIENT_INGREDIENTS' | 'STOCK_UNVERIFIED' | null = null;
        const missingIngredients: string[] = [];
        const perIngredientCapacity = new Map<string, { capacity: number; requiredBasePerServing: number }>();

        for (const item of recipe.ingredients.filter(row => !row.isOptional)) {
            const ing = item.ingredient;
            const total = ing.batches.reduce((sum, batch) => sum.add(batch.quantityRemaining), new Prisma.Decimal(0));
            const usable = ing.batches
                .filter(batch => isIngredientBatchUsable(batch, now))
                .reduce((sum, batch) => sum.add(batch.quantityRemaining), new Prisma.Decimal(0));

            const requiredPerServing = roundQty3(item.quantityBase.div(recipe.yieldQuantity)).toNumber();

            if (!total.eq(ing.quantity) || ing.reserved.lt(0) || ing.batches.some(batch => batch.quantityRemaining.lt(0))) {
                saleUnavailableReason = 'STOCK_UNVERIFIED';
                servings = 0;
                perIngredientCapacity.set(ing.id, { capacity: 0, requiredBasePerServing: requiredPerServing });
                continue;
            }

            const available = Prisma.Decimal.max(0, usable.sub(ing.reserved));
            const capacity = available.add('0.0005').mul(recipe.yieldQuantity).div(item.quantityBase).ceil().sub(1);
            const capNum = Math.max(0, capacity.toNumber());
            perIngredientCapacity.set(ing.id, { capacity: capNum, requiredBasePerServing: requiredPerServing });
            servings = Math.min(servings, capNum);
            if (available.lt(roundQty3(item.quantityBase.div(recipe.yieldQuantity)))) {
                missingIngredients.push(ing.name);
            }
        }

        if (servings === Number.MAX_SAFE_INTEGER) servings = 0;
        if (servings === 0 && saleUnavailableReason === null) saleUnavailableReason = 'INSUFFICIENT_INGREDIENTS';

        for (const item of recipe.ingredients.filter(row => !row.isOptional)) {
            const cap = perIngredientCapacity.get(item.ingredientId);
            const isLimiting = cap !== undefined && cap.capacity === servings && servings <= 10;
            const entry: AffectedPreparedProductEvidence = {
                productId: product.id,
                productName: product.name,
                sku: product.sku,
                recipeId: recipe.id,
                recipeVersion: recipe.version,
                producibleServings: servings,
                canSell: saleUnavailableReason === null && servings > 0,
                saleUnavailableReason,
                isLimitingIngredient: isLimiting,
                requiredBasePerServing: cap?.requiredBasePerServing ?? null,
                missingIngredients
            };
            const list = affectedByIngredient.get(item.ingredientId) ?? [];
            list.push(entry);
            affectedByIngredient.set(item.ingredientId, list);
        }
    }

    // 2. Evaluate each active ingredient
    const items: PreparedIngredientEvidenceSnapshot[] = [];
    for (const ing of ingredients) {
        const physical = Number(ing.quantity);
        const reserved = Number(ing.reserved);
        const minThreshold = Number(ing.minThreshold);
        const lots = assessLotEvidence(ing.batches, now);
        const usable = lots.usableBase;
        const available = Number(Math.max(0, Math.min(physical, usable) - reserved).toFixed(3));
        const expiredQuantity = Number(
            ing.batches
                .filter(b => Number(b.quantityRemaining) > 0 && b.expirationDate && b.expirationDate <= now)
                .reduce((sum, b) => sum + Number(b.quantityRemaining), 0)
                .toFixed(3)
        );
        const qualityHoldQuantity = Number(
            ing.batches
                .filter(b => Number(b.quantityRemaining) > 0 && b.qualityStatus !== 'AVAILABLE')
                .reduce((sum, b) => sum + Number(b.quantityRemaining), 0)
                .toFixed(3)
        );
        const unknownExpiryBatchCount = ing.batches.filter(
            b => Number(b.quantityRemaining) > 0 && b.expirationDate === null
        ).length;
        const usableBatchCount = ing.batches.filter(
            b => Number(b.quantityRemaining) > 0 && isIngredientBatchUsable(b, now)
        ).length;

        const discrepancyDetails: string[] = [];
        if (Math.abs(lots.totalBase - physical) > 0.001) {
            discrepancyDetails.push(`Tổng các lô (${lots.totalBase} ${ing.baseUnit}) không khớp tồn tổng (${physical} ${ing.baseUnit}).`);
        }
        if (reserved < 0 || reserved > physical) {
            discrepancyDetails.push(`Lượng giữ chỗ (${reserved} ${ing.baseUnit}) không hợp lệ so với tồn tổng (${physical} ${ing.baseUnit}).`);
        }
        if (ing.batches.some(b => Number(b.quantityRemaining) < 0)) {
            discrepancyDetails.push('Phát hiện lô nguyên liệu có số lượng âm.');
        }
        const discrepancyDetected = discrepancyDetails.length > 0;

        let consumed7d = 0;
        let consumed30d = 0;
        let forecast: NormalizedForecastEvidence;
        try {
            const { movements, rawForecast } = await prisma.$transaction(async tx => ({
                movements: await readVerifiedDemandLedger(tx, 'INGREDIENT', ing.id, since30d, windowEnd),
                rawForecast: await readDemandForecast(tx, 'INGREDIENT', ing.id, now)
            }), { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 5000 });
            consumed7d = Number(consumedLedgerQuantity(movements.filter(m => m.createdAt >= since7d)).toNumber().toFixed(3));
            consumed30d = Number(consumedLedgerQuantity(movements).toNumber().toFixed(3));
            // Validate forecast through existing projectBusinessDayDemand helper
            projectBusinessDayDemand(rawForecast);
            forecast = normalizeForecast(rawForecast);
        } catch {
            forecast = normalizeForecast(null, 'Không thể xác minh lịch sử tiêu thụ hoặc dự báo cho nguyên liệu này.');
        }

        const dailyRate7d = Number((consumed7d / 7).toFixed(3));
        const dailyRate30d = Number((consumed30d / 30).toFixed(3));
        const effectiveDailyRate = forecast.dailyRate ?? (dailyRate7d > 0 ? dailyRate7d : null);
        const coverageDays = effectiveDailyRate && effectiveDailyRate > 0
            ? Number((available / effectiveDailyRate).toFixed(2))
            : null;

        const affectedProducts = affectedByIngredient.get(ing.id) ?? [];
        const limitingProductIds = affectedProducts
            .filter(p => p.isLimitingIngredient || !p.canSell)
            .map(p => p.productId);

        const prefilterReasons: InventoryPrefilterReason[] = [];
        if (discrepancyDetected) prefilterReasons.push('INVENTORY_DISCREPANCY');
        if (available <= 0) prefilterReasons.push('OUT_OF_STOCK');
        else if (minThreshold > 0 && available <= minThreshold) prefilterReasons.push('BELOW_THRESHOLD');
        else if (minThreshold > 0 && available <= minThreshold * 1.5) prefilterReasons.push('NEAR_THRESHOLD');
        if (expiredQuantity > 0) prefilterReasons.push('EXPIRED_STOCK');
        if (lots.nearExpiryBase > 0) prefilterReasons.push('NEAR_EXPIRY');
        if (qualityHoldQuantity > 0) prefilterReasons.push('QUALITY_HOLD');
        if (unknownExpiryBatchCount > 0) prefilterReasons.push('UNKNOWN_EXPIRY');
        if (limitingProductIds.length > 0) prefilterReasons.push('LIMITING_INGREDIENT');

        const needsLlmAnalysis = prefilterReasons.length > 0;
        if (!needsLlmAnalysis) prefilterReasons.push('SAFE_STOCK');

        const versionSeed = {
            ingredientId: ing.id,
            rowVersion: ing.rowVersion,
            movementCursor: ing.movementCursor.toString(),
            physical,
            reserved,
            usable,
            available,
            minThreshold,
            expiredQuantity,
            nearExpiryBase: lots.nearExpiryBase,
            limitingProductIds
        };

        items.push({
            itemType: 'INGREDIENT',
            ingredientId: ing.id,
            name: ing.name,
            sku: ing.sku,
            baseUnit: ing.baseUnit,
            physical,
            reserved,
            usable,
            available,
            minThreshold,
            expiredQuantity,
            nearExpiryQuantity: lots.nearExpiryBase,
            qualityHoldQuantity,
            unknownExpiryBatchCount,
            batchCount: ing.batches.length,
            usableBatchCount,
            discrepancyDetected,
            discrepancyDetails,
            consumed7d,
            consumed30d,
            dailyRate7d,
            dailyRate30d,
            coverageDays,
            forecast,
            affectedProducts,
            limitingProductIds,
            prefilterReasons,
            needsLlmAnalysis,
            sourceId: `ingredient:${ing.id}`,
            sourceVersion: sha256(versionSeed),
            rowVersion: ing.rowVersion,
            movementCursor: ing.movementCursor.toString(),
            readAt,
            provenance: 'BACKEND_ATTESTED'
        });
    }

    return {
        purpose: 'PREPARED_INVENTORY_ANALYSIS' as const,
        scope: 'INGREDIENT' as const,
        capturedAt: readAt,
        totalChecked: items.length + invalidRecipeProducts.length,
        skippedSafeCount: items.filter(i => !i.needsLlmAnalysis).length,
        needsAnalysisCount: items.filter(i => i.needsLlmAnalysis).length + invalidRecipeProducts.length,
        items,
        invalidRecipeProducts
    };
}
