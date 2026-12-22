import {
    InventoryTransactionType,
    Prisma,
    inventoryExpiryCutoff,
    packagedStockBalance
} from '@cafe-project/database';
import { roundMoney2, toDecimal } from '../../../common/ingredient-cost.utils';
import { assessLotEvidence } from '../../agent/ingredient-demand-risk';
import type {
    DashboardCatalogProduct,
    DashboardIngredientRecord,
    DashboardInventoryTxRecord,
    DashboardOrderRecord
} from '../dashboard.repository';
import type {
    AnalyticsMetadata,
    DatePeriodWindow,
    DaysOfCoverStatus,
    IngredientInventoryItem,
    InventoryAnalyticsResponse,
    PackagedInventoryItem,
    PreparedBrewabilityItem
} from '../dashboard.types';
import { VN_TIMEZONE } from '../dashboard.validator';
import { isOrderEligibleForRevenue, isSaleOrderItem } from './financial.analytics';

function computeDaysOfCover(
    availableQty: number | null,
    consumedInPeriod: number,
    periodDays: number
): { avgDaily: number | null; daysOfCover: number | null; status: DaysOfCoverStatus } {
    if (availableQty === null) {
        return { avgDaily: null, daysOfCover: null, status: 'INSUFFICIENT_DATA' };
    }
    if (availableQty <= 0) {
        const rate = consumedInPeriod > 0 && periodDays > 0 ? Number((consumedInPeriod / periodDays).toFixed(3)) : 0;
        return { avgDaily: rate, daysOfCover: 0, status: 'OUT_OF_STOCK' };
    }
    if (periodDays <= 0) {
        return { avgDaily: null, daysOfCover: null, status: 'INSUFFICIENT_DATA' };
    }
    if (consumedInPeriod <= 0) {
        return { avgDaily: 0, daysOfCover: null, status: 'NO_CONSUMPTION_HISTORY' };
    }
    const avgDaily = consumedInPeriod / periodDays;
    if (avgDaily <= 0) {
        return { avgDaily: 0, daysOfCover: null, status: 'ZERO_DEMAND' };
    }
    return {
        avgDaily: Number(avgDaily.toFixed(3)),
        daysOfCover: Number((availableQty / avgDaily).toFixed(1)),
        status: 'CALCULATED'
    };
}

export function ingredientStockBalance(ing: DashboardIngredientRecord, snapshotAt: Date) {
    const lotEv = assessLotEvidence(ing.batches, snapshotAt);
    const physical = Number(ing.quantity);
    const reserved = Number(ing.reserved);
    const stockValid =
        Math.abs(physical - lotEv.totalBase) <= 0.001 &&
        reserved >= 0 &&
        reserved <= lotEv.usableBase;
    const availableQty = stockValid
        ? Number(Math.max(0, Math.min(physical, lotEv.usableBase) - reserved).toFixed(3))
        : null;
    return { lotEv, physical, reserved, stockValid, availableQty };
}

export function buildInventoryAnalytics(
    period: DatePeriodWindow,
    catalogProducts: DashboardCatalogProduct[],
    ingredients: DashboardIngredientRecord[],
    periodTxs: DashboardInventoryTxRecord[],
    periodOrders: DashboardOrderRecord[],
    cogsInPeriod: number,
    snapshotAt: Date
): InventoryAnalyticsResponse {
    const expiryCutoff = inventoryExpiryCutoff(snapshotAt);

    // Aggregate ingredient consumption & waste in selected period
    const ingUsage = new Map<
        string,
        {
            consumeQty: Prisma.Decimal;
            consumeCost: Prisma.Decimal;
            wasteQty: Prisma.Decimal;
            wasteCost: Prisma.Decimal;
        }
    >();

    // Aggregate packaged product ORDER outflow in selected period
    const prodOutflow = new Map<string, number>();

    for (const tx of periodTxs) {
        if (tx.ingredientId) {
            const cur = ingUsage.get(tx.ingredientId) ?? {
                consumeQty: new Prisma.Decimal(0),
                consumeCost: new Prisma.Decimal(0),
                wasteQty: new Prisma.Decimal(0),
                wasteCost: new Prisma.Decimal(0)
            };
            const absQty = toDecimal(tx.quantity).abs();
            const absCost = toDecimal(tx.totalCost).abs();
            if (tx.type === InventoryTransactionType.CONSUME) {
                cur.consumeQty = cur.consumeQty.add(absQty);
                cur.consumeCost = cur.consumeCost.add(absCost);
            } else if (tx.type === InventoryTransactionType.WASTE) {
                cur.wasteQty = cur.wasteQty.add(absQty);
                cur.wasteCost = cur.wasteCost.add(absCost);
            }
            ingUsage.set(tx.ingredientId, cur);
        } else if (tx.productId && tx.type === InventoryTransactionType.ORDER && toDecimal(tx.quantity).lt(0)) {
            prodOutflow.set(tx.productId, (prodOutflow.get(tx.productId) ?? 0) + Number(toDecimal(tx.quantity).abs()));
        }
    }

    // Aggregate sold quantity per product from COMPLETED eligible orders
    const soldByProduct = new Map<string, number>();
    for (const order of periodOrders) {
        if (!isOrderEligibleForRevenue(order)) continue;
        for (const item of order.items) {
            if (!isSaleOrderItem(item)) continue;
            soldByProduct.set(item.productId, (soldByProduct.get(item.productId) ?? 0) + item.quantity);
        }
    }

    // 1. Ingredients group
    let ingredientStockValueDec = new Prisma.Decimal(0);
    let totalConsumeCostDec = new Prisma.Decimal(0);
    let totalWasteCostDec = new Prisma.Decimal(0);

    const ingredientAvailableMap = new Map<string, { name: string; unit: string; available: number }>();

    const ingredientItems: IngredientInventoryItem[] = ingredients.map((ing) => {
        const balance = ingredientStockBalance(ing, snapshotAt);
        const { lotEv, physical, reserved } = balance;
        const remainingLots = ing.batches.filter(b => toDecimal(b.quantityRemaining).gt(0));
        const lotQuantity = remainingLots.reduce((sum, b) => sum.add(b.quantityRemaining), new Prisma.Decimal(0));
        const stockValid = balance.stockValid && lotQuantity.equals(ing.quantity);
        const availableQty = stockValid ? balance.availableQty : null;
        const threshold = Number(ing.minThreshold);

        ingredientAvailableMap.set(ing.id, {
            name: ing.name,
            unit: ing.baseUnit,
            available: availableQty ?? Math.max(0, Math.min(physical, lotEv.usableBase) - reserved)
        });

        const expiredQty = ing.batches
            .filter((b) => b.expirationDate !== null && b.expirationDate <= snapshotAt && toDecimal(b.quantityRemaining).gt(0))
            .reduce((s, b) => s + Number(b.quantityRemaining), 0);
        const unknownExpiryLots = ing.batches.filter(
            (b) => b.expirationDate === null && toDecimal(b.quantityRemaining).gt(0)
        ).length;
        const nonAvailableLots = ing.batches.filter(
            (b) => b.qualityStatus !== 'AVAILABLE' && toDecimal(b.quantityRemaining).gt(0)
        ).length;

        const batchValue = remainingLots.reduce(
            (sum, b) => sum.add(toDecimal(b.quantityRemaining).mul(toDecimal(b.unitCost))),
            new Prisma.Decimal(0)
        );
        // Physical value includes unusable lots, never unallocated aggregate stock.
        const stockValueDec = roundMoney2(batchValue);
        ingredientStockValueDec = ingredientStockValueDec.add(stockValueDec);

        const usage = ingUsage.get(ing.id);
        const consumeQty = Number(usage?.consumeQty ?? 0);
        const consumeCost = Number(roundMoney2(usage?.consumeCost ?? new Prisma.Decimal(0)));
        const wasteQty = Number(usage?.wasteQty ?? 0);
        const wasteCost = Number(roundMoney2(usage?.wasteCost ?? new Prisma.Decimal(0)));
        totalConsumeCostDec = totalConsumeCostDec.add(toDecimal(consumeCost));
        totalWasteCostDec = totalWasteCostDec.add(toDecimal(wasteCost));

        const doc = computeDaysOfCover(availableQty, consumeQty, period.days);

        let status: IngredientInventoryItem['status'] = 'HEALTHY';
        if (!stockValid) status = 'INTEGRITY_WARNING';
        else if ((availableQty ?? 0) <= 0) status = 'OUT_OF_STOCK';
        else if (threshold > 0 && (availableQty ?? 0) <= threshold) status = 'LOW_STOCK';

        const slowMoving = (availableQty ?? 0) > 0 && consumeQty === 0 && period.days >= 7;

        return {
            ingredientId: ing.id,
            ingredientName: ing.name,
            sku: ing.sku,
            isActive: ing.isActive,
            baseUnit: ing.baseUnit,
            physicalQty: physical,
            reservedQty: reserved,
            usableQty: lotEv.usableBase,
            availableQty,
            minThreshold: threshold,
            stockValid,
            status,
            nearExpiryQty: lotEv.nearExpiryBase,
            expiredQty: Number(expiredQty.toFixed(3)),
            unknownExpiryLots,
            nonAvailableLots,
            costPerBaseUnit: Number(ing.costPerBaseUnit),
            stockValue: Number(stockValueDec),
            consumeQtyInPeriod: consumeQty,
            consumeCostInPeriod: consumeCost,
            wasteQtyInPeriod: wasteQty,
            wasteCostInPeriod: wasteCost,
            avgDailyConsumption: doc.avgDaily,
            daysOfCover: doc.daysOfCover,
            daysOfCoverStatus: doc.status,
            slowMoving
        };
    });

    // 2. Packaged Products group (requiresRecipe === false)
    let packagedStockValueDec = new Prisma.Decimal(0);
    let unvaluedPackagedProducts = 0;

    const packagedItems: PackagedInventoryItem[] = catalogProducts
        .filter((p) => p.requiresRecipe === false)
        .map((prod) => {
            const inv = prod.inventory;
            const physical = inv?.quantity ?? 0;
            const reserved = inv?.reservedStock ?? 0;
            const threshold = inv?.minThreshold ?? 0;
            const batches = inv?.batches ?? [];

            const balance = inv
                ? packagedStockBalance(inv, snapshotAt)
                : { eligible: 0, available: 0, valid: true };
            const availableQty = balance.valid ? balance.available : null;

            const nearExpiryQty = batches
                .filter((b) => b.quantity > 0 && b.expirationDate > snapshotAt && b.expirationDate <= expiryCutoff)
                .reduce((s, b) => s + b.quantity, 0);
            const expiredQty = batches
                .filter((b) => b.quantity > 0 && b.expirationDate <= snapshotAt)
                .reduce((s, b) => s + b.quantity, 0);

            const costPrice = Number(prod.costPrice);
            let stockValue: number | null = null;
            if (costPrice > 0) {
                const val = roundMoney2(toDecimal(physical).mul(toDecimal(costPrice)));
                packagedStockValueDec = packagedStockValueDec.add(val);
                stockValue = Number(val);
            } else if (physical > 0) {
                unvaluedPackagedProducts += 1;
            }

            const consumedQty = prodOutflow.get(prod.id) ?? soldByProduct.get(prod.id) ?? 0;
            const doc = computeDaysOfCover(availableQty, consumedQty, period.days);

            let status: PackagedInventoryItem['status'] = 'HEALTHY';
            if (!balance.valid) status = 'INTEGRITY_WARNING';
            else if ((availableQty ?? 0) <= 0) status = 'OUT_OF_STOCK';
            else if (threshold > 0 && (availableQty ?? 0) <= threshold) status = 'LOW_STOCK';

            const slowMoving = (availableQty ?? 0) > 0 && consumedQty === 0 && period.days >= 7;

            return {
                productId: prod.id,
                productName: prod.name,
                sku: prod.sku,
                isActive: prod.isActive,
                unit: inv?.unit ?? 'sp',
                physicalQty: physical,
                reservedQty: reserved,
                eligibleQty: balance.eligible,
                availableQty,
                minThreshold: threshold,
                stockValid: balance.valid,
                status,
                nearExpiryQty,
                expiredQty,
                currentCostPrice: costPrice,
                stockValue,
                consumedQtyInPeriod: consumedQty,
                avgDailyConsumption: doc.avgDaily,
                daysOfCover: doc.daysOfCover,
                daysOfCoverStatus: doc.status,
                slowMoving
            };
        });

    // 3. Prepared Products Brewability group (requiresRecipe === true)
    const preparedItems: PreparedBrewabilityItem[] = catalogProducts
        .filter((p) => p.requiresRecipe === true)
        .map((prod) => {
            const activeRecipe = prod.recipes[0];
            const soldQtyInPeriod = soldByProduct.get(prod.id) ?? 0;

            if (!activeRecipe || activeRecipe.ingredients.length === 0) {
                return {
                    productId: prod.id,
                    productName: prod.name,
                    sku: prod.sku,
                    isActive: prod.isActive,
                    hasActiveRecipe: false,
                    maxServings: null,
                    limitingIngredientId: null,
                    limitingIngredientName: null,
                    limitingIngredientUnit: null,
                    limitingIngredientAvailable: null,
                    limitingRequiredPerServing: null,
                    status: 'NO_RECIPE',
                    soldQtyInPeriod
                };
            }

            const yieldQty = Number(activeRecipe.yieldQuantity) > 0 ? Number(activeRecipe.yieldQuantity) : 1;
            const mandatory = activeRecipe.ingredients.filter((ri) => !ri.isOptional);

            if (mandatory.length === 0) {
                return {
                    productId: prod.id,
                    productName: prod.name,
                    sku: prod.sku,
                    isActive: prod.isActive,
                    hasActiveRecipe: true,
                    maxServings: null,
                    limitingIngredientId: null,
                    limitingIngredientName: null,
                    limitingIngredientUnit: null,
                    limitingIngredientAvailable: null,
                    limitingRequiredPerServing: null,
                    status: 'READY',
                    soldQtyInPeriod
                };
            }

            let minServings = Number.POSITIVE_INFINITY;
            let limitingId: string | null = null;
            let limitingName: string | null = null;
            let limitingUnit: string | null = null;
            let limitingAvailable: number | null = null;
            let limitingRequired: number | null = null;

            for (const ri of mandatory) {
                const reqPerServing = Number(ri.quantityBase) / yieldQty;
                if (reqPerServing <= 0) continue;
                const ingInfo = ingredientAvailableMap.get(ri.ingredientId);
                const avail = ingInfo?.available ?? 0;
                const possible = Math.floor(avail / reqPerServing);
                if (possible < minServings) {
                    minServings = possible;
                    limitingId = ri.ingredientId;
                    limitingName = ingInfo?.name ?? 'Nguyên liệu';
                    limitingUnit = ingInfo?.unit ?? '';
                    limitingAvailable = avail;
                    limitingRequired = Number(reqPerServing.toFixed(3));
                }
            }

            const maxServings = Number.isFinite(minServings) ? minServings : null;
            let status: PreparedBrewabilityItem['status'] = 'READY';
            if (maxServings === 0) status = 'UNAVAILABLE';
            else if (maxServings !== null && maxServings <= 10) status = 'LOW_CAPACITY';

            return {
                productId: prod.id,
                productName: prod.name,
                sku: prod.sku,
                isActive: prod.isActive,
                hasActiveRecipe: true,
                maxServings,
                limitingIngredientId: limitingId,
                limitingIngredientName: limitingName,
                limitingIngredientUnit: limitingUnit,
                limitingIngredientAvailable: limitingAvailable,
                limitingRequiredPerServing: limitingRequired,
                status,
                soldQtyInPeriod
            };
        });

    const totalPhysicalStockValue = Number(roundMoney2(packagedStockValueDec.add(ingredientStockValueDec)));

    const warnings: string[] = [];
    if (unvaluedPackagedProducts > 0) {
        warnings.push(
            `Có ${unvaluedPackagedProducts} sản phẩm đóng gói còn tồn kho nhưng chưa có giá vốn nhập (costPrice = 0); không tính vào giá trị tồn kho.`
        );
    }
    const integrityCount =
        packagedItems.filter((i) => !i.stockValid).length +
        ingredientItems.filter((i) => !i.stockValid).length;
    if (integrityCount > 0) {
        warnings.push(
            `Phát hiện ${integrityCount} mặt hàng cần đối chiếu tồn tổng, tồn lô hoặc giữ chỗ. Giá trị nguyên liệu chỉ tính theo số lượng còn trên lô.`
        );
    }

    const metadata: AnalyticsMetadata = {
        period: {
            preset: period.preset,
            days: period.days,
            from: period.fromDate,
            to: period.toDate
        },
        comparisonPeriod: {
            from: period.previousFromDate,
            to: period.previousToDate,
            days: period.days
        },
        timezone: VN_TIMEZONE,
        calculatedAt: snapshotAt.toISOString(),
        snapshotAt: snapshotAt.toISOString(),
        dataSources: ['Inventory', 'InventoryBatch', 'Ingredient', 'IngredientBatch', 'Recipe', 'InventoryTransaction'],
        timeBasis: 'Tồn kho hiện tại là snapshot tại thời điểm tính toán; tiêu hao và hao hụt tính theo kỳ đã chọn.',
        dataQuality: {
            status: integrityCount > 0 ? 'DEGRADED' : warnings.length > 0 ? 'WARNING' : 'GOOD',
            warnings,
            limitations: [
                'Hệ thống chưa lưu ảnh chụp giá trị tồn kho bình quân lịch sử theo ngày, nên không tính chỉ số Inventory Turnover từ tồn kho hiện tại.',
                'Không cộng số lượng các nguyên liệu khác đơn vị tính (g, ml, cái) thành một tổng số lượng chung.',
                'Khả năng pha chế được tách riêng khỏi tồn kho vật lý và không cộng trùng vào giá trị tồn kho.'
            ]
        }
    };

    const activePackaged = packagedItems.filter((i) => i.isActive);
    const activePrepared = preparedItems.filter((i) => i.isActive);
    const activeIngredients = ingredientItems.filter((i) => i.isActive);

    return {
        metadata,
        snapshotAt: snapshotAt.toISOString(),
        valuation: {
            packagedStockValue: Number(roundMoney2(packagedStockValueDec)),
            ingredientStockValue: Number(roundMoney2(ingredientStockValueDec)),
            totalPhysicalStockValue,
            unvaluedPackagedProducts,
            note: 'Chỉ cộng giá trị tồn vật lý của sản phẩm đóng gói và nguyên liệu; không cộng trùng sản phẩm pha chế.'
        },
        turnover: {
            status: 'INSUFFICIENT_DATA',
            value: null,
            cogsInPeriod,
            currentPhysicalStockValue: totalPhysicalStockValue,
            reason: 'Chưa đủ dữ liệu tồn kho bình quân lịch sử đáng tin cậy trong kỳ (hệ thống chỉ lưu snapshot tồn hiện tại); không dùng tồn cuối kỳ thay thế tồn bình quân.'
        },
        summary: {
            packaged: {
                total: packagedItems.length,
                active: activePackaged.length,
                lowStock: activePackaged.filter((i) => i.status === 'LOW_STOCK').length,
                outOfStock: activePackaged.filter((i) => i.status === 'OUT_OF_STOCK').length,
                nearExpiry: packagedItems.filter((i) => i.nearExpiryQty > 0).length,
                integrityWarnings: packagedItems.filter((i) => !i.stockValid).length
            },
            prepared: {
                total: preparedItems.length,
                active: activePrepared.length,
                ready: activePrepared.filter((i) => i.status === 'READY').length,
                lowCapacity: activePrepared.filter((i) => i.status === 'LOW_CAPACITY').length,
                unavailable: activePrepared.filter((i) => i.status === 'UNAVAILABLE').length,
                noRecipe: activePrepared.filter((i) => i.status === 'NO_RECIPE').length
            },
            ingredients: {
                total: ingredientItems.length,
                active: activeIngredients.length,
                lowStock: activeIngredients.filter((i) => i.status === 'LOW_STOCK').length,
                outOfStock: activeIngredients.filter((i) => i.status === 'OUT_OF_STOCK').length,
                nearExpiry: ingredientItems.filter((i) => i.nearExpiryQty > 0).length,
                expiredLotsPresent: ingredientItems.filter((i) => i.expiredQty > 0).length,
                integrityWarnings: ingredientItems.filter((i) => !i.stockValid).length,
                totalConsumeCostInPeriod: Number(roundMoney2(totalConsumeCostDec)),
                totalWasteCostInPeriod: Number(roundMoney2(totalWasteCostDec))
            }
        },
        packagedItems,
        preparedItems,
        ingredientItems
    };
}
