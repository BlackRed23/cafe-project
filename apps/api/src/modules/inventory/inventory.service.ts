import { HttpError } from '../../common/http-error';
import { prisma, Prisma, demandWindow, readDemandLedger, readVerifiedDemandLedger, consumedLedgerQuantity, DemandHistoryError, packagedStockBalance,
    loadVerifiedReconciliationProposals, loadActiveInventoryAlertStatuses, type VerifiedPurchaseReconciliationProposal } from '@cafe-project/database';
import { inventoryRepository, type InventoryRecord, type InventoryTransactionRecord } from './inventory.repository';
import type { AdjustInventoryInput, ImportInventoryInput, UpdateThresholdInput } from './inventory.validator';
import { scanCommittedBusinessEvent, createAgentLogViaAgentService } from '../agent/agent.client';
import { randomUUID } from 'node:crypto';
export type InventoryStatus = 'OUT_OF_STOCK' | 'LOW_STOCK' | 'IN_STOCK';

export type ThresholdWarning = {
    level: 'strong' | 'warning' | 'info';
    message: string;
};

export type InventoryDto = {
    id: string;
    inventoryId: string;
    productId: string;
    productImageUrl: string | null;
    productName: string;
    productSku: string;
    categoryName: string;
    quantity: number;
    stock: number;
    reservedStock: number;
    availableStock: number;
    minThreshold: number;
    minStock: number;
    unit: string;
    status: InventoryStatus;
    createdAt: Date;
    updatedAt: Date;
    safetyStock?: number;
    leadTimeDemand?: number;
    recommendedThreshold?: number;
    hasOpenPurchaseRequest?: boolean;
    openPurchaseRequestId?: string;
    openPurchaseRequestCode?: string;
    openPurchaseRequestStatus?: string;
    openPurchaseRequestReconciliationState?: 'NONE' | 'ANALYZING' | 'CANCEL' | 'DECREASE' | 'INCREASE' | 'KEEP' | 'REVIEW' | 'STALE';
    openPurchaseRequestProposal?: VerifiedPurchaseReconciliationProposal | null;
    sellableQuantity: number;
    // Business status is separate from stock status: discontinued products keep
    // physical stock visible but never qualify for automatic replenishment.
    productIsActive: boolean;
    businessStatus: 'ACTIVE' | 'DISCONTINUED';
    replenishmentEligible: boolean;
    batches?: InventoryRecord['batches'];
};

export type InventoryTransactionDto = {
    id: string;
    productId: string;
    productName: string;
    productSku: string;
    itemType: 'INGREDIENT' | 'PRODUCT';
    unit: string;
    batchCode: string | null;
    type: string;
    quantity: number;
    previousQty: number | null;
    newQty: number | null;
    note: string | null;
    createdBy: string | null;
    createdByEmail: string | null;
    createdAt: Date;
    referenceType?: string | null;
    referenceId?: string | null;
    orderItemId?: string | null;
    saleProductId?: string | null;
    saleProductName?: string | null;
    saleQuantity?: number | null;
    saleUnit?: string | null;
};

export type InventoryMutationDto = {
    inventory: InventoryDto;
    stockAfter: number;
    minThreshold: number;
    message: string;
    warnings: ThresholdWarning[];
    purchaseQuantity?: number;
    purchaseUnit?: string | null;
    conversionQuantity?: number | null;
    conversionTargetUnit?: string | null;
    convertedQuantity?: number;
    stockBefore?: number;
};

const getStatus = (availableStock: number, minThreshold: number): InventoryStatus => {
    if (availableStock <= 0) return 'OUT_OF_STOCK';
    if (availableStock <= minThreshold) return 'LOW_STOCK';

    return 'IN_STOCK';
};

const isReplenishmentEligible = (inventory: InventoryRecord): boolean =>
    inventory.product.requiresRecipe === false && inventory.product.isActive && !inventory.product.deletedAt;

const toInventoryDto = (inventory: InventoryRecord): InventoryDto => {
    const batches = inventory.batches ?? [];
    const balance = packagedStockBalance({ ...inventory, batches });
    const sellableQuantity = balance.eligible;
    const availableStock = balance.valid ? balance.available : 0;
    const replenishmentEligible = isReplenishmentEligible(inventory);

    return {
        id: inventory.id,
        inventoryId: inventory.id,
        productId: inventory.productId,
        productImageUrl: inventory.product.imageUrl,
        productName: inventory.product.name,
        productSku: inventory.product.sku,
        categoryName: inventory.product.category.name,
        quantity: inventory.quantity,
        stock: inventory.quantity,
        reservedStock: inventory.reservedStock,
        availableStock,
        sellableQuantity,
        minThreshold: inventory.minThreshold,
        minStock: inventory.minThreshold,
        unit: inventory.unit,
        status: getStatus(availableStock, inventory.minThreshold),
        createdAt: inventory.createdAt,
        updatedAt: inventory.updatedAt,
        productIsActive: inventory.product.isActive && !inventory.product.deletedAt,
        businessStatus: replenishmentEligible ? 'ACTIVE' : 'DISCONTINUED',
        replenishmentEligible,
        batches
    };
};

const toTransactionDto = (transaction: InventoryTransactionRecord): InventoryTransactionDto => {
    const rawQty = Number(transaction.quantity);
    const rawType = String(transaction.type);
    const reason = transaction.reason ?? '';

    let normalizedType = rawType === 'ADJUSTMENT' ? 'ADJUST' : rawType;
    let signedQty = rawQty;

    if (rawType === 'RESERVE' || (rawType === 'ORDER' && reason.startsWith('Giữ '))) {
        normalizedType = 'RESERVE';
        signedQty = -Math.abs(rawQty);
    } else if (rawType === 'RELEASE' || rawType === 'CANCEL') {
        normalizedType = 'RELEASE';
        signedQty = Math.abs(rawQty);
    } else if (rawType === 'DEDUCT' || rawType === 'CONSUME') {
        normalizedType = 'DEDUCT';
        signedQty = -Math.abs(rawQty);
    } else if (rawType === 'WASTE' || rawType === 'EXPIRE' || rawType === 'VOID') {
        normalizedType = rawType;
        signedQty = -Math.abs(rawQty);
    } else if (rawType === 'ORDER' || rawType === 'SIMULATE_SALE') {
        signedQty = -Math.abs(rawQty);
    } else if (rawType === 'IMPORT' || rawType === 'RESTORE_SIMULATION') {
        signedQty = Math.abs(rawQty);
    }

    const isIngredient = Boolean(transaction.ingredientId || transaction.ingredient);
    const itemName =
        transaction.ingredient?.name ??
        transaction.product?.name ??
        'Nguyên liệu / Sản phẩm';
    const itemSku =
        transaction.ingredient?.sku ??
        transaction.product?.sku ??
        '';
    const itemUnit =
        transaction.ingredient?.baseUnit ??
        transaction.product?.servingUnit ??
        '';
    const batchCode =
        transaction.batch?.batchCode ??
        transaction.legacyBatch?.batchCode ??
        null;

    return {
        id: transaction.id,
        productId: transaction.productId ?? transaction.ingredientId ?? '',
        productName: itemName,
        productSku: itemSku,
        itemType: isIngredient ? 'INGREDIENT' : 'PRODUCT',
        unit: itemUnit,
        batchCode,
        type: normalizedType,
        quantity: signedQty,
        previousQty: null,
        newQty: null,
        note: transaction.reason,
        createdBy: transaction.user?.name ?? null,
        createdByEmail: transaction.user?.email ?? null,
        createdAt: transaction.createdAt
    };
};

const normalizeNote = (note: string | null | undefined): string | null => {
    if (!note) return null;

    return note;
};

const appendConversionNote = (note: string | null, conversionNote: string | null): string | null => {
    if (!conversionNote) return note;
    return note ? `${note} | ${conversionNote}` : conversionNote;
};

const ensureInventoryExists = async (id: string): Promise<InventoryRecord> => {
    const inventory = await inventoryRepository.findById(id);

    if (!inventory) {
        throw new HttpError(404, 'Không tìm thấy tồn kho.');
    }

    return inventory;
};

const assertPackagedProductInventory = (inventory: InventoryRecord): void => {
    if (inventory.product.requiresRecipe !== false) {
        throw new HttpError(400, 'Chỉ sản phẩm đóng gói (không cần công thức) mới được phép nhập, điều chỉnh hoặc kiểm kê tồn kho thành phẩm.');
    }
};

const toSupplierDto = (supplierProduct: Awaited<ReturnType<typeof getSupplierProductsForSuggestion>>[number]) => ({
    supplierId: supplierProduct.supplierId,
    supplierName: supplierProduct.supplier.name,
    isPreferred: supplierProduct.isPreferred,
    priority: null,
    leadTimeDays: supplierProduct.leadTimeDays,
    moq: supplierProduct.minOrderQuantity,
    purchasePrice: Number(supplierProduct.price)
});

const getSupplierProductsForSuggestion = async (productId: string) => {
    return prisma.supplierProduct.findMany({
        where: {
            productId,
            supplier: {
                status: 'ACTIVE',
                deletedAt: null
            }
        },
        include: { supplier: true },
        orderBy: [{ isPreferred: 'desc' }, { leadTimeDays: 'asc' }, { price: 'asc' }]
    });
};

const getThresholdWarnings = (inputThreshold: number, leadTimeDemand: number, recommendedThreshold: number): ThresholdWarning[] => {
    const warnings: ThresholdWarning[] = [];

    if (inputThreshold < leadTimeDemand) {
        warnings.push({
            level: 'strong',
            message: 'Ngưỡng này quá thấp so với tốc độ bán và thời gian nhập hàng.'
        });
    } else if (inputThreshold < recommendedThreshold) {
        warnings.push({
            level: 'warning',
            message: 'Ngưỡng thấp hơn đề xuất, có nguy cơ thiếu hàng trong thời gian chờ nhập.'
        });
    }

    if (inputThreshold > recommendedThreshold * 3) {
        warnings.push({
            level: 'warning',
            message: 'Ngưỡng này cao bất thường, có thể gây tồn kho quá nhiều.'
        });
    }

    return warnings;
};

export const getInventories = async (salesAsOf = new Date()): Promise<InventoryDto[]> => {
    const inventories = await inventoryRepository.findMany();

    const openPRs = await prisma.purchaseRequestItem.findMany({
        where: {
            request: {
                status: {
                    in: ['PENDING', 'APPROVED', 'SENT']
                }
            }
        },
        include: {
            request: true
        }
    });

    const openPRMap = new Map<string, (typeof openPRs)[number]['request']>();
    for (const prItem of openPRs) {
        if (prItem.inventoryId && !openPRMap.has(prItem.inventoryId)) {
            openPRMap.set(prItem.inventoryId, prItem.request);
        }
    }

    const openPrIds = [...new Set([...openPRMap.values()].map(pr => pr.id))];
    const openPrProductIds = inventories
        .filter(inv => openPRMap.has(inv.id))
        .map(inv => inv.productId);
    const [proposalMap, alertStatusMap] = await Promise.all([
        loadVerifiedReconciliationProposals(prisma, openPrIds, salesAsOf),
        loadActiveInventoryAlertStatuses(prisma, 'PRODUCT', openPrProductIds)
    ]);

    // Physical list may include discontinued stock; demand/threshold inputs only use sellable products.
    const productIds = inventories.filter(isReplenishmentEligible).map(inv => inv.productId);
    const salesWindowDays = 30;
    const bufferDays = 2;
    const delayBufferDays = 2;
    const { windowStart: salesWindowStart, windowEnd } = demandWindow(salesAsOf, salesWindowDays);
    const salesHistory = await prisma.$transaction(tx =>
        readDemandLedger(tx, 'PRODUCT', productIds, salesWindowStart, windowEnd),
        { isolationLevel: 'RepeatableRead', timeout: 4000 });
    const salesMap = new Map<string, Prisma.Decimal>();
    for (const row of salesHistory.rows) {
        if (row.productId) {
            salesMap.set(row.productId, (salesMap.get(row.productId) ?? new Prisma.Decimal(0)).minus(row.quantity));
        }
    }

    const supplierProducts = await prisma.supplierProduct.findMany({
        where: {
            productId: { in: productIds },
            supplier: { status: 'ACTIVE', deletedAt: null }
        },
        orderBy: [{ isPreferred: 'desc' }, { leadTimeDays: 'asc' }, { price: 'asc' }]
    });

    const supplierMap = new Map<string | null, (typeof supplierProducts)[number]>();
    for (const sp of supplierProducts) {
        if (!supplierMap.has(sp.productId)) {
            supplierMap.set(sp.productId, sp);
        }
    }

    return inventories.map(inv => {
        const dto = toInventoryDto(inv);
        const openPR = openPRMap.get(inv.id);
        const proposal = openPR ? (proposalMap.get(openPR.id) ?? null) : null;
        const alertStatus = openPR ? alertStatusMap.get(inv.productId) : undefined;
        let openPurchaseRequestReconciliationState: InventoryDto['openPurchaseRequestReconciliationState'];
        if (openPR) {
            if (alertStatus === 'PENDING' || alertStatus === 'RUNNING') {
                openPurchaseRequestReconciliationState = 'ANALYZING';
            } else if (proposal && !proposal.isStale) {
                openPurchaseRequestReconciliationState = proposal.decision;
            } else if (proposal && proposal.isStale) {
                openPurchaseRequestReconciliationState = 'STALE';
            } else {
                openPurchaseRequestReconciliationState = 'NONE';
            }
        }
        const requestFields = {
            hasOpenPurchaseRequest: !!openPR,
            openPurchaseRequestId: openPR?.id,
            openPurchaseRequestCode: openPR?.requestNumber,
            openPurchaseRequestStatus: openPR?.status,
            ...(openPR ? {
                openPurchaseRequestReconciliationState,
                openPurchaseRequestProposal: proposal && !proposal.isStale ? proposal : null
            } : {})
        };
        // Keep physical inventory visible. An incomplete demand history must
        // not produce an apparently verified suggested threshold.
        if (!isReplenishmentEligible(inv) || salesHistory.truncated ||
            salesHistory.unverifiedItemIds.has(inv.productId)) return { ...dto, ...requestFields };

        const totalSalesInWindow = Number(salesMap.get(inv.productId) ?? 0);
        const avgDailySales = totalSalesInWindow / salesWindowDays;
        const baseDailySales = avgDailySales > 0 ? avgDailySales : 1;
        
        const primarySupplierProduct = supplierMap.get(inv.productId);
        const leadTimeDays = primarySupplierProduct?.leadTimeDays || 3;
        const effectiveLeadTimeDays = leadTimeDays + delayBufferDays;

        const leadTimeDemand = Math.ceil(baseDailySales * effectiveLeadTimeDays);
        const safetyStock = Math.max(1, Math.ceil(baseDailySales * bufferDays));
        const recommendedThreshold = Math.ceil(leadTimeDemand + safetyStock);

        return {
            ...dto,
            ...requestFields,
            safetyStock,
            leadTimeDemand,
            recommendedThreshold
        };
    });
};

export const getInventoryById = async (id: string): Promise<InventoryDto> => {
    // Read-only detail: discontinued packaged stock remains viewable for reconciliation.
    const inventory = await inventoryRepository.findById(id, 'physical');
    if (!inventory) throw new HttpError(404, 'Không tìm thấy tồn kho.');
    return toInventoryDto(inventory);
};

export const getInventoryTransactions = async (): Promise<InventoryTransactionDto[]> => {
    const transactions = await inventoryRepository.findTransactions();
    // Order ingredient movements store orderItemId, not a productId. Resolve
    // the original sold product once for the entire read, without inferring
    // from timestamps, today's recipe, or free-text transaction reasons.
    const orderItemIds = [...new Set(transactions
        .filter(row => row.ingredientId && row.referenceType === 'Order' && row.orderItemId)
        .map(row => row.orderItemId!))];
    const orderItems = orderItemIds.length
        ? await prisma.orderItem.findMany({
            where: { id: { in: orderItemIds } },
            select: { id: true, productId: true, quantity: true, product: { select: { name: true, servingUnit: true } } }
        })
        : [];
    const itemsById = new Map(orderItems.map(item => [item.id, item]));

    return transactions.map(row => {
        const orderItem = row.referenceType === 'Order' && row.orderItemId
            ? itemsById.get(row.orderItemId) : undefined;
        const isRecipeSimulation = Boolean(row.ingredientId && row.referenceType === 'SimulateSaleRecipe' &&
            row.referenceId && row.productId && row.product?.name);
        const simulatedCups = isRecipeSimulation
            ? /\[sim-cups:(\d+)\]/.exec(row.reason || '') : null;
        const dto = toTransactionDto(row);
        return {
            ...dto,
            referenceType: row.referenceType,
            referenceId: row.referenceId,
            orderItemId: row.orderItemId,
            saleProductId: orderItem?.productId ?? (isRecipeSimulation ? row.productId : null),
            saleProductName: orderItem?.product.name ?? (isRecipeSimulation ? row.product?.name ?? null : null),
            saleQuantity: orderItem?.quantity ??
                (simulatedCups && Number(simulatedCups[1]) > 0 ? Number(simulatedCups[1]) : null),
            saleUnit: orderItem?.product.servingUnit ?? (isRecipeSimulation ? row.product?.servingUnit ?? null : null)
        };
    });
};

export const importInventory = async (input: ImportInventoryInput, userId: string): Promise<InventoryMutationDto> => {
    const eventId = input.requestId;
    const inventory = await ensureInventoryExists(input.inventoryId);
    assertPackagedProductInventory(inventory);
    const stockBefore = inventory.quantity;
    let importQuantity = input.quantity ?? 0;
    let purchaseQuantity: number | undefined;
    let purchaseUnit: string | null = null;
    let conversionQuantity: number | null = null;
    let conversionTargetUnit: string | null = null;
    let conversionNote: string | null = null;

    if (input.purchaseQuantity !== undefined) {
        const supplierProduct = input.supplierProductId
            ? await prisma.supplierProduct.findUnique({ where: { id: input.supplierProductId }, include: { supplier: true } })
            : input.supplierId
              ? await prisma.supplierProduct.findUnique({
                    where: { supplierId_productId: { supplierId: input.supplierId, productId: inventory.productId } },
                    include: { supplier: true }
                })
              : null;

        if (!supplierProduct || supplierProduct.productId !== inventory.productId) {
            throw new HttpError(400, 'Chưa có quy cách nhập hàng cho sản phẩm này.');
        }

        if (!supplierProduct.purchaseUnit || !supplierProduct.conversionQuantity || !supplierProduct.conversionTargetUnit) {
            throw new HttpError(400, 'Chưa có quy cách nhập hàng cho sản phẩm này.');
        }

        if (supplierProduct.conversionTargetUnit !== inventory.unit) {
            throw new HttpError(400, `Quy cách nhập hàng quy đổi sang ${supplierProduct.conversionTargetUnit}, không khớp đơn vị tồn kho ${inventory.unit}.`);
        }

        purchaseQuantity = input.purchaseQuantity;
        purchaseUnit = supplierProduct.purchaseUnit;
        conversionQuantity = supplierProduct.conversionQuantity;
        conversionTargetUnit = supplierProduct.conversionTargetUnit;
        const converted = new Prisma.Decimal(input.purchaseQuantity).mul(supplierProduct.conversionQuantity);
        if (!converted.isInteger() || !converted.gt(0) || converted.gt(2147483647))
            throw new HttpError(400, 'Số lượng quy đổi phải là số nguyên dương trong giới hạn tồn kho.');
        importQuantity = converted.toNumber();
        conversionNote = `Nhập ${input.purchaseQuantity} ${purchaseUnit}; quy cách 1 ${purchaseUnit} = ${conversionQuantity} ${conversionTargetUnit}; kho tăng ${importQuantity} ${inventory.unit}`;
    }

    if (!Number.isSafeInteger(importQuantity) || importQuantity <= 0) {
        throw new HttpError(400, 'Số lượng phải lớn hơn 0.');
    }

    if ((input.unitCost === undefined) === (input.totalCost === undefined) || !eventId) {
        throw new HttpError(400, 'Thiếu mã yêu cầu hoặc chi phí nhập không hợp lệ.');
    }
    const actualCost = input.totalCost !== undefined ? new Prisma.Decimal(input.totalCost)
        : new Prisma.Decimal(input.unitCost!).mul(input.purchaseQuantity ?? importQuantity);
    const { inventory: updatedInventory, replayed } = await inventoryRepository.importStock(inventory, importQuantity, actualCost, eventId, appendConversionNote(normalizeNote(input.note), conversionNote), userId, input.batchCode, input.expirationDate);
    const dto = toInventoryDto(updatedInventory);
    const availableStockAfter = dto.availableStock;
    const isLow = dto.minThreshold > 0 && availableStockAfter <= dto.minThreshold;
    const isWarning = dto.minThreshold > 0 && availableStockAfter > dto.minThreshold && availableStockAfter <= dto.minThreshold * 1.5;

    if (!replayed) createAgentLogViaAgentService({
        action: 'INVENTORY_IMPORTED',
        result: 'SUCCESS',
        reasoning: `Đã nhập kho sản phẩm ${dto.productName}. Tồn kho đã được cập nhật.`,
        input: {
            productId: inventory.productId,
            productName: dto.productName,
            quantityBefore: stockBefore,
            quantityAfter: dto.quantity,
            availableStock: availableStockAfter,
            minThreshold: dto.minThreshold,
            triggerType: 'MANUAL_IMPORT'
        },
        output: {
            description: `Đã nhập kho sản phẩm ${dto.productName}. Tồn kho đã được cập nhật.`
        },
        creator: userId ? { connect: { id: userId } } : undefined
    }).catch(console.error);

    if (!replayed) scanCommittedBusinessEvent('INVENTORY_IMPORTED', eventId, userId).catch((error) => {
        console.error('[AI_AGENT] Failed to scan inventory after inventory import', error);
    });

    let message = 'Nhập kho thành công. Đủ hàng.';
    if (isLow) message = 'Số lượng sau nhập vẫn chưa đủ an toàn.';
    else if (isWarning) message = 'Nhập kho thành công nhưng tồn khả dụng vẫn ở mức sắp hết.';

    const warningsArr: ThresholdWarning[] = [];
    if (isLow) {
        warningsArr.push({ level: 'warning', message: 'Số lượng sau nhập vẫn chưa đủ an toàn.' });
    } else if (isWarning) {
        warningsArr.push({ level: 'warning', message: 'Nhập kho thành công nhưng tồn khả dụng vẫn ở mức sắp hết.' });
    }

    return {
        inventory: dto,
        stockAfter: dto.quantity,
        minThreshold: dto.minThreshold,
        message,
        warnings: warningsArr,
        purchaseQuantity,
        purchaseUnit,
        conversionQuantity,
        conversionTargetUnit,
        convertedQuantity: importQuantity,
        stockBefore
    };
};

export const adjustInventory = async (input: AdjustInventoryInput, userId: string): Promise<InventoryMutationDto> => {
    const eventId = randomUUID();
    const inventory = await ensureInventoryExists(input.inventoryId);
    assertPackagedProductInventory(inventory);

    if (input.quantity === 0) {
        throw new HttpError(400, 'Số lượng điều chỉnh không được bằng 0.');
    }

    const { inventory: updatedInventory } = await inventoryRepository.adjustStock(inventory, input.quantity, normalizeNote(input.note), userId, input.batchId, eventId);
    const dto = toInventoryDto(updatedInventory);

    const availableStockAfter = dto.availableStock;
    const isLow = dto.minThreshold > 0 && availableStockAfter <= dto.minThreshold;
    const isWarning = dto.minThreshold > 0 && availableStockAfter > dto.minThreshold && availableStockAfter <= dto.minThreshold * 1.5;

    createAgentLogViaAgentService({
        action: 'INVENTORY_ADJUSTED',
        result: 'SUCCESS',
        reasoning: `Đã điều chỉnh tồn kho sản phẩm ${dto.productName}.`,
        input: {
            productId: inventory.productId,
            productName: dto.productName,
            quantityBefore: inventory.quantity,
            quantityAfter: dto.quantity,
            availableStock: availableStockAfter,
            minThreshold: dto.minThreshold,
            triggerType: 'MANUAL_ADJUSTMENT'
        },
        output: {
            description: `Đã điều chỉnh tồn kho sản phẩm ${dto.productName}.`
        },
        creator: userId ? { connect: { id: userId } } : undefined
    }).catch(console.error);

    // Positive adjustments also reset the red episode when stock recovers.
    scanCommittedBusinessEvent('INVENTORY_ADJUSTED', eventId, userId).catch((error) => {
        console.error('[AI_AGENT] Failed to scan inventory after inventory adjustment', error);
    });

    let message = 'Điều chỉnh thành công. Đủ hàng.';
    if (isLow) message = 'Tồn khả dụng sau điều chỉnh đã chạm hoặc thấp hơn ngưỡng, cần xem xét nhập hàng.';
    else if (isWarning) message = 'Tồn khả dụng sau điều chỉnh ở mức sắp hết.';

    const warningsArr: ThresholdWarning[] = [];
    if (isLow) warningsArr.push({ level: 'warning', message: 'Số lượng sau điều chỉnh thấp hơn ngưỡng, cần nhập hàng.' });
    else if (isWarning) warningsArr.push({ level: 'warning', message: 'Số lượng sau điều chỉnh chạm ngưỡng.' });

    return {
        inventory: dto,
        stockAfter: dto.quantity,
        minThreshold: dto.minThreshold,
        message,
        warnings: warningsArr
    };
};

export const updateInventoryThreshold = async (input: UpdateThresholdInput): Promise<InventoryMutationDto> => {
    const inventory = await ensureInventoryExists(input.inventoryId);

    if (input.minThreshold < 0) {
        throw new HttpError(400, 'Ngưỡng không được âm.');
    }

    let warnings: ThresholdWarning[];
    try {
        const suggestion = await getInventoryThresholdSuggestion(input.inventoryId);
        warnings = getThresholdWarnings(input.minThreshold, suggestion.leadTimeDemand, suggestion.recommendedThreshold);
    } catch (error) {
        // A missing/unverified demand history prevents an automatic suggestion,
        // not the manager's existing manual threshold-setting operation.
        if (!(error instanceof HttpError) || error.statusCode !== 409 ||
            !['DEMAND_PROVENANCE_UNVERIFIED', 'DEMAND_HISTORY_TRUNCATED', 'DEMAND_SUBJECT_UNSUPPORTED'].includes(error.code ?? '')) throw error;
        warnings = [{ level: 'warning', message: 'Lưu ngưỡng do người quản lý thiết lập; chưa có đề xuất ngưỡng từ lịch sử tiêu hao đã xác minh.' }];
    }
    const updatedInventory = await inventoryRepository.updateThreshold(inventory, input.minThreshold);
    const dto = toInventoryDto(updatedInventory);

    return {
        inventory: dto,
        stockAfter: dto.quantity,
        minThreshold: dto.minThreshold,
        message: warnings.length > 0 ? warnings[0].message : 'Cập nhật ngưỡng tồn kho thành công.',
        warnings
    };
};

export const getInventoryThresholdSuggestion = async (inventoryId: string, salesAsOf = new Date()) => {
    const inventory = await ensureInventoryExists(inventoryId);
    if (inventory.product.requiresRecipe !== false)
        throw new HttpError(409, 'Chỉ tính ngưỡng nhập cho sản phẩm quản lý kho trực tiếp.', 'DEMAND_SUBJECT_UNSUPPORTED');
    const salesWindowDays = 30;
    const bufferDays = 2;
    const delayBufferDays = 2;

    const supplierProducts = await getSupplierProductsForSuggestion(inventory.productId);
    const primarySupplierProduct = supplierProducts[0] ?? null;

    const leadTimeDays = primarySupplierProduct?.leadTimeDays || 3;
    const effectiveLeadTimeDays = leadTimeDays + delayBufferDays;

    const { windowStart: salesWindowStart, windowEnd } = demandWindow(salesAsOf, salesWindowDays);
    const salesTransactions = await prisma.$transaction(tx =>
        readVerifiedDemandLedger(tx, 'PRODUCT', inventory.productId, salesWindowStart, windowEnd),
        { isolationLevel: 'RepeatableRead', timeout: 4000 }).catch(error => {
            if (error instanceof DemandHistoryError) throw new HttpError(409,
                'Chưa đủ dữ liệu tiêu hao đã xác minh để đề xuất ngưỡng tồn kho.', error.code);
            throw error;
        });

    const totalSalesInWindow = consumedLedgerQuantity(salesTransactions).toNumber();
    const avgDailySales = totalSalesInWindow / salesWindowDays;
    const baseDailySales = avgDailySales > 0 ? avgDailySales : 1;
    
    const leadTimeDemand = Math.ceil(baseDailySales * effectiveLeadTimeDays);
    const safetyStock = Math.max(1, Math.ceil(baseDailySales * bufferDays));
    
    const recommendedThreshold = Math.ceil(leadTimeDemand + safetyStock);

    const warnings = getThresholdWarnings(inventory.minThreshold, leadTimeDemand, recommendedThreshold);

    if (supplierProducts.length === 0) {
        warnings.push({
            level: 'info',
            message: 'Sản phẩm chưa gắn nhà cung cấp, hệ thống đang dùng thời gian nhập hàng mặc định 3 ngày.'
        });
    }

    const unit = inventory.unit || 'đơn vị';
    const explanation = avgDailySales > 0
        ? `Sản phẩm ${inventory.product.name} đang được tính ngưỡng. Dựa trên tốc độ bán trung bình ${Number(avgDailySales.toFixed(2))} ${unit}/ngày, thời gian nhập hàng thực tế ${effectiveLeadTimeDays} ngày và dự phòng rủi ro, hệ thống gợi ý hàng an toàn là ${safetyStock} ${unit} và ngưỡng đề xuất là ${recommendedThreshold} ${unit}.`
        : `Sản phẩm ${inventory.product.name} chưa có lịch sử bán hàng. Hệ thống dùng tốc độ bán giả định 1 ${unit}/ngày và gợi ý mức an toàn là ${safetyStock} ${unit}, tổng ngưỡng đề xuất là ${recommendedThreshold} ${unit}.`;

    return {
        inventoryId: inventory.id,
        productId: inventory.productId,
        productName: inventory.product.name,
        inventoryUnit: unit,
        explanation,
        currentStock: inventory.quantity,
        stock: inventory.quantity,
        reservedStock: inventory.reservedStock,
        availableStock: toInventoryDto(inventory).availableStock,
        currentThreshold: inventory.minThreshold,
        salesWindowDays,
        totalSalesInWindow,
        avgDailySales: Number(avgDailySales.toFixed(2)),
        baseDailySales: Number(baseDailySales.toFixed(2)),
        leadTimeDays,
        delayBufferDays,
        effectiveLeadTimeDays,
        bufferDays,
        safetyStock,
        leadTimeDemand,
        recommendedThreshold,
        supplier: primarySupplierProduct ? toSupplierDto(primarySupplierProduct) : null,
        backupSuppliers: supplierProducts.slice(1).map(toSupplierDto),
        supplierCapacityAvailable: false,
        capacityNote: 'SupplierProduct hiện chưa có availableQuantity/capacity; hệ thống không tự kết luận nhà cung cấp đủ hay thiếu.',
        warnings: warnings.map((warning) => warning.message),
        warningDetails: warnings
    };
};
