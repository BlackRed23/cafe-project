import {
    GoodsReceiptStatus,
    InventoryTransactionType,
    Prisma,
    PurchaseRequestStatus
} from '@cafe-project/database';
import { prisma } from '@cafe-project/database';
import {
    calculateMovingAverageCost,
    roundCost4,
    roundMoney2,
    roundQty3,
    toDecimal
} from '../../common/ingredient-cost.utils';
import { convertToBaseQuantity } from '../../common/unit-conversion';
import { recalculateCostsForIngredient } from '../recipe/recipe.service';
import type {
    CreatePurchaseRequestInput,
    PurchaseRequestFiltersInput,
    ReceivePurchaseRequestInput
} from './purchase.validator';
import { duplicateReceiptItemIndex } from './purchase.receipt-validation';
import { HttpError } from '../../common/http-error';
import { createHash } from 'node:crypto';
import { verifyAndLockAutomaticNeed, lockProductPurchaseSource, ensureNoProductPurchaseInProgress, type VerifiedPurchaseNeed } from './purchase-need.guard';

const sourceAuditSelect = {
    id: true,
    action: true,
    reference_type: true,
    reference_id: true,
    result: true,
    fallback_used: true,
    triggered_at: true,
    output: true
} satisfies Prisma.AgentLogSelect;

export const purchaseInclude = {
    aggregationMember: { include: { aggregation: { select: { mergedRequestId: true, requestId: true,
        reason: true, members: { select: { purchaseRequestId: true } } } } } },
    aggregationResult: { include: { members: { select: { purchaseRequestId: true } } } },
    supplier: { include: { products: true, ingredients: true } },
    requester: { select: { id: true, name: true, email: true } },
    approver: { select: { id: true, name: true, email: true } },
    items: {
        include: {
            inventory: { include: { product: { include: { category: true } } } },
            product: true,
            ingredient: { include: { category: true } },
            sourceAudit: { select: sourceAuditSelect },
            sourceItems: {
                select: {
                    id: true,
                    requestId: true,
                    ingredientId: true,
                    productId: true,
                    sourceAuditId: true,
                    actionGraphId: true,
                    sourceAudit: { select: sourceAuditSelect },
                    request: {
                        select: {
                            id: true,
                            requestNumber: true,
                            aiGenerated: true,
                            requestedBy: true,
                            agentProposalId: true,
                            demandSourceKey: true
                        }
                    }
                }
            }
        }
    },
    receipts: {
        orderBy: { receivedAt: 'desc' }
    }
} satisfies Prisma.PurchaseRequestInclude;

// truy vấn và yêu cầu nhập hàng 

export type PurchaseRequestRecord = Prisma.PurchaseRequestGetPayload<{ include: typeof purchaseInclude }>;
export const ACTIVE_PURCHASE_REQUEST_STATUSES = [
    PurchaseRequestStatus.PENDING,
    PurchaseRequestStatus.APPROVED,
    PurchaseRequestStatus.SENT
] as const;
export const ACTIVE_PURCHASE_REQUEST_MESSAGE = 'Sản phẩm/Nguyên liệu này đã có yêu cầu nhập hàng đang xử lý.';

// One canonical demand fingerprint for preflight, transaction replay and
// persisted PRs. Keep the existing field ordering for historical requests.
export const purchaseDemandHash = (input: CreatePurchaseRequestInput): string => createHash('sha256')
    .update(JSON.stringify({ supplierId: input.supplierId, notes: input.notes ?? null,
        items: input.items.map(i => ({ ingredientId: i.ingredientId, inventoryId: i.inventoryId,
            quantity: i.quantity, unitPrice: i.unitPrice ?? null, notes: i.notes ?? null })) }))
    .digest('hex');

type PendingPurchaseItem = Prisma.PurchaseRequestItemCreateWithoutRequestInput & {
    quantity: number;
    unitPrice: Prisma.Decimal;
};

/**
 * Shared persistence for validated PENDING requests. The caller owns the
 * transaction, source locks, supplier checks and duplicate checks. Never
 * starts a nested transaction or accepts an approval/status override.
 */
export async function persistPendingPurchaseRequest(
    tx: Prisma.TransactionClient, input: CreatePurchaseRequestInput,
    userId: string | null, requestNumber: string, items: PendingPurchaseItem[]
): Promise<PurchaseRequestRecord> {
    const totalAmount = items.reduce((sum, item) =>
        sum.add(item.unitPrice.mul(item.quantity)), new Prisma.Decimal(0));
    return tx.purchaseRequest.create({
        data: {
            requestNumber,
            supplierId: input.supplierId,
            demandSourceKey: input.demandSourceKey ?? null,
            demandHash: input.demandSourceKey ? purchaseDemandHash(input) : null,
            notes: input.notes,
            aiGenerated: userId === null,
            totalAmount: roundMoney2(totalAmount),
            requestedBy: userId,
            status: PurchaseRequestStatus.PENDING,
            items: { create: items }
        },
        include: purchaseInclude
    });
}

export const purchaseRepository = {
    async findMany(filters: PurchaseRequestFiltersInput = {}): Promise<PurchaseRequestRecord[]> {
        return prisma.purchaseRequest.findMany({
            where: {
                ...(filters.status ? { status: filters.status } : {}),
                ...(filters.supplierId ? { supplierId: filters.supplierId } : {}),
                ...(filters.aiGenerated !== undefined ? { aiGenerated: filters.aiGenerated } : {})
            },
            include: purchaseInclude,
            orderBy: { createdAt: 'desc' }
        });
    },

    async findById(id: string): Promise<PurchaseRequestRecord | null> {
        return prisma.purchaseRequest.findUnique({ where: { id }, include: purchaseInclude });
    },

    async supplierExists(supplierId: string): Promise<boolean> {
        return Boolean(
            await prisma.supplier.findFirst({
                where: { id: supplierId, status: { not: 'INACTIVE' }, deletedAt: null },
                select: { id: true }
            })
        );
    },

    async inventoriesByIds(ids: string[]) {
        return prisma.inventory.findMany({
            where: { id: { in: ids }, product: { isActive: true } },
            include: { product: true }
        });
    },

    async hasActiveRequestForInventory(inventoryId: string): Promise<boolean> {
        const item = await prisma.purchaseRequestItem.findFirst({
            where: { inventoryId, request: { status: { in: [...ACTIVE_PURCHASE_REQUEST_STATUSES] } } },
            select: { id: true }
        });
        return Boolean(item);
    },

    async hasActiveRequestForIngredient(ingredientId: string): Promise<boolean> {
        const item = await prisma.purchaseRequestItem.findFirst({
            where: { ingredientId, request: { status: { in: [...ACTIVE_PURCHASE_REQUEST_STATUSES] } } },
            select: { id: true }
        });
        return Boolean(item);
    },

    async create(input: CreatePurchaseRequestInput, userId: string, requestNumber: string): Promise<PurchaseRequestRecord> {
        return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
            if (input.demandSourceKey) {
                await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${input.demandSourceKey}))::text`;
                const previous = await tx.purchaseRequest.findUnique({ where: { demandSourceKey: input.demandSourceKey } });
                if (previous) {
                    if (previous.requestedBy === userId && previous.demandHash === purchaseDemandHash(input))
                        return tx.purchaseRequest.findUniqueOrThrow({ where: { id: previous.id }, include: purchaseInclude });
                    throw new HttpError(409, 'Nguồn nhu cầu đã được dùng cho nội dung khác.');
                }
            }
            const inventoryIds = input.items.map((i) => i.inventoryId).filter((id): id is string => Boolean(id));
            const ingredientIds = input.items.map((i) => i.ingredientId).filter((id): id is string => Boolean(id));

            for (const inventoryId of [...new Set(inventoryIds)].sort())
                await lockProductPurchaseSource(tx, inventoryId);

            const inventories = inventoryIds.length > 0
                ? await tx.inventory.findMany({
                      where: { id: { in: inventoryIds }, product: { isActive: true } },
                      include: { product: true }
                  })
                : [];
            const inventoryById = new Map(inventories.map((inv) => [inv.id, inv]));

            const ingredients = ingredientIds.length > 0
                ? await tx.ingredient.findMany({
                      where: { id: { in: ingredientIds }, isActive: true, deletedAt: null }
                  })
                : [];
            const ingredientById = new Map(ingredients.map((ing) => [ing.id, ing]));

            const supplierIngredients = ingredientIds.length > 0
                ? await tx.supplierIngredient.findMany({
                      where: { supplierId: input.supplierId, ingredientId: { in: ingredientIds } }
                  })
                : [];
            const supplierIngredientByIngId = new Map(supplierIngredients.map((si) => [si.ingredientId, si]));

            if (inventoryIds.length > 0) {
                for (const inventory of inventories) {
                    if (inventory.product.requiresRecipe || inventory.product.deletedAt || inventory.product.pendingDeleteUntil)
                        throw new HttpError(409, 'Chỉ sản phẩm đóng gói đang kinh doanh mới được tạo yêu cầu nhập kho sản phẩm.');
                    await ensureNoProductPurchaseInProgress(tx, inventory.id, inventory.productId);
                }
            }

            if (ingredientIds.length > 0) {
                const verifiedAutomaticNeeds: VerifiedPurchaseNeed[] = [];
                // Run every verified auto-shortage read under the SAME ingredient
                // advisory lock held by the proposal execute writer. A caller
                // choosing a different demandSourceKey cannot create a second
                // active PR for the same Backend-attested LOW_STOCK need.
                const automaticNeed = input.aiGenerated ||
                    Boolean(input.demandSourceKey?.startsWith('ai-ln-agent-'));
                for (const ingId of [...new Set(ingredientIds)].sort()) {
                    if (automaticNeed) {
                        verifiedAutomaticNeeds.push(await verifyAndLockAutomaticNeed(tx, ingId));
                    } else {
                        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${'purchasing-demand:' + ingId}))::text`;
                    }
                }
                const activeIngItem = !automaticNeed && !input.demandSourceKey ? await tx.purchaseRequestItem.findFirst({
                    where: {
                        ingredientId: { in: ingredientIds },
                        request: { status: { in: [...ACTIVE_PURCHASE_REQUEST_STATUSES] } }
                    },
                    select: { id: true }
                }) : null;
                if (activeIngItem) throw new Error(ACTIVE_PURCHASE_REQUEST_MESSAGE);
                // Keep this validated attestation local to the transaction.
                // It must never be reconstructed from a caller hash or note.
                if (verifiedAutomaticNeeds.length) {
                    const request = await createRequest(tx);
                    await tx.agentLog.create({ data: {
                        action: 'AI_LN_AUTOMATIC_SHORTAGE_PR_CREATED',
                        result: 'SUCCESS',
                        reference_type: 'PurchaseRequest', reference_id: request.id,
                        createdBy: userId, fallback_used: false,
                        input: JSON.stringify({
                            needIdentities: verifiedAutomaticNeeds.map(need => need.identity),
                            sourceKeysSha256: input.demandSourceKey
                                ? createHash('sha256').update(input.demandSourceKey).digest('hex') : null,
                            attested: verifiedAutomaticNeeds
                        }),
                        output: JSON.stringify({ purchaseRequestId: request.id, status: request.status }),
                        reasoning: 'Current Backend lot, stocktake, inbound and active PR evidence verified under shared ingredient transaction lock.'
                    } });
                    return request;
                }
            }

            return createRequest(tx);
            async function createRequest(tx: Prisma.TransactionClient): Promise<PurchaseRequestRecord> {
            const createItemsData: PendingPurchaseItem[] = [];

            for (const item of input.items) {
                if (item.ingredientId) {
                    const ing = ingredientById.get(item.ingredientId);
                    if (!ing) throw new Error(`Ingredient not found: ${item.ingredientId}`);
                    const supIng = supplierIngredientByIngId.get(ing.id);

                    let resolvedUnitPrice: Prisma.Decimal;
                    if (item.unitPrice !== undefined && item.unitPrice !== null) {
                        resolvedUnitPrice = roundMoney2(toDecimal(item.unitPrice));
                    } else if (supIng) {
                        resolvedUnitPrice = roundMoney2(toDecimal(supIng.pricePerBaseUnit).mul(toDecimal(supIng.conversionQuantity)));
                    } else {
                        resolvedUnitPrice = roundMoney2(toDecimal(ing.costPerBaseUnit));
                    }

                    createItemsData.push({
                        ingredient: { connect: { id: ing.id } },
                        quantity: item.quantity,
                        unitPrice: resolvedUnitPrice,
                        notes: item.notes ?? null
                    });
                } else if (item.inventoryId) {
                    const inventory = inventoryById.get(item.inventoryId);
                    if (!inventory) throw new Error(`Inventory not found: ${item.inventoryId}`);
                    const unitPrice = roundMoney2(toDecimal(item.unitPrice ?? 0));
                    createItemsData.push({
                        inventory: { connect: { id: inventory.id } },
                        product: { connect: { id: inventory.productId } },
                        quantity: item.quantity,
                        unitPrice,
                        notes: item.notes ?? null
                    });
                }
            }

            return persistPendingPurchaseRequest(tx, input, userId, requestNumber, createItemsData);
            }
        }, { timeout: 20000 });
    },

    async updateStatus(id: string, data: Prisma.PurchaseRequestUpdateInput): Promise<PurchaseRequestRecord> {
        return prisma.purchaseRequest.update({ where: { id }, data, include: purchaseInclude });
    },

    async receive(request: PurchaseRequestRecord, input: ReceivePurchaseRequestInput, userId: string): Promise<PurchaseRequestRecord> {
        if (duplicateReceiptItemIndex(input.items) !== -1) {
            throw new HttpError(400, 'Each purchase request item can appear only once per receipt.');
        }
        const payloadHash = createHash('sha256').update(JSON.stringify({
            purchaseOrderId: input.purchaseOrderId ?? null,
            supplierInvoiceNo: input.supplierInvoiceNo ?? null,
            note: input.note ?? null,
            items: input.items
        })).digest('hex');

        if (input.idempotencyKey) {
            const existingReceipt = await prisma.goodsReceipt.findUnique({
                where: { idempotencyKey: input.idempotencyKey }
            });
            if (existingReceipt && existingReceipt.purchaseRequestId === request.id &&
                existingReceipt.receivedBy === userId && existingReceipt.requestHash === payloadHash) {
                const existingPr = await prisma.purchaseRequest.findUnique({
                    where: { id: request.id },
                    include: purchaseInclude
                });
                if (existingPr) return existingPr;
            }
            if (existingReceipt) throw new HttpError(409, 'Mã nhận hàng đã dùng với nội dung khác.');
        }
        let retries = 0;
        let lastError: unknown = null;

        while (retries < 3) {
            try {
                return await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
                    // All receipts for the same approved demand serialize here.
                    await tx.$queryRaw`SELECT "id" FROM "PurchaseRequest" WHERE "id" = ${request.id} FOR UPDATE`;
                    if (input.idempotencyKey) {
                        const existingReceipt = await tx.goodsReceipt.findUnique({
                            where: { idempotencyKey: input.idempotencyKey }
                        });
                        if (existingReceipt && existingReceipt.purchaseRequestId === request.id &&
                            existingReceipt.receivedBy === userId && existingReceipt.requestHash === payloadHash) {
                            const existingPr = await tx.purchaseRequest.findUnique({
                                where: { id: request.id },
                                include: purchaseInclude
                            });
                            if (existingPr) return existingPr;
                        }
                        if (existingReceipt) throw new HttpError(409, 'Mã nhận hàng đã dùng với nội dung khác.');
                    }
                    const freshItems = await tx.purchaseRequestItem.findMany({
                        where: { requestId: request.id }
                    });
                    if (!input.purchaseOrderId && await tx.purchaseOrder.count({
                        where: { purchaseRequestId: request.id }
                    }) > 0) {
                        throw new HttpError(409, 'Yêu cầu đã có PO; phải nhận hàng qua PO có trạng thái hợp lệ.');
                    }
                    let po: Awaited<ReturnType<typeof tx.purchaseOrder.findUnique>> | null = null;
                    if (input.purchaseOrderId) {
                        po = await tx.purchaseOrder.findUnique({ where: { id: input.purchaseOrderId } });
                        if (!po || po.purchaseRequestId !== request.id ||
                            !['CONFIRMED', 'PARTIALLY_RECEIVED'].includes(po.status)) {
                            throw new HttpError(409, 'PO chưa được xác nhận hoặc không thể tiếp tục nhận hàng.');
                        }
                    }

                    const currentRequest = await tx.purchaseRequest.findUnique({
                        where: { id: request.id },
                        select: { status: true, emailSentAt: true, receivedAmount: true }
                    });
                    if (
                        currentRequest?.status === PurchaseRequestStatus.RECEIVED ||
                        currentRequest?.status === PurchaseRequestStatus.COMPLETED
                    ) {
                        throw new Error('Yêu cầu nhập hàng này đã được nhận đủ trước đó, không thể cộng kho lần nữa.');
                    }
                    if (currentRequest?.status !== PurchaseRequestStatus.SENT && !currentRequest?.emailSentAt) {
                        throw new Error('Chỉ có thể nhận hàng sau khi xác nhận đặt hàng.');
                    }

                    const receiptNumber = `GR-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
                    const goodsReceipt = await tx.goodsReceipt.create({
                        data: {
                            receiptNumber,
                            status: GoodsReceiptStatus.CONFIRMED,
                            purchaseRequestId: request.id,
                            receivedBy: userId,
                            supplierInvoiceNo: input.supplierInvoiceNo?.trim() || null,
                            note: input.note?.trim() || null,
                            idempotencyKey: input.idempotencyKey?.trim() || null,
                            requestHash: input.idempotencyKey ? payloadHash : null,
                            purchaseOrderId: po?.id ?? null
                        }
                    });

                    let totalReceivedAmountToIncrement = new Prisma.Decimal(0);
                    const batchCounters: Record<string, number> = {};
                    const affectedIngredientIds = new Set<string>();

                    for (const receiveItem of input.items) {
                        if (receiveItem.receivedQuantity <= 0) {
                            throw new Error('Số lượng thực nhận phải lớn hơn 0.');
                        }
                        const requestItem = request.items.find((item) => item.id === receiveItem.purchaseRequestItemId);
                        if (!requestItem) throw new Error('Purchase request item not found.');
                        const latestItem = freshItems.find(item => item.id === requestItem.id);
                        if (!latestItem) throw new HttpError(409, 'Purchase item no longer exists.');
                        const poItem = po ? await tx.purchaseOrderItem.findFirst({
                                where: { purchaseOrderId: po.id, purchaseRequestItemId: requestItem.id }
                            }) : null;
                        const packaged = !latestItem.ingredientId;
                        if (po) {
                            if (!poItem || poItem.ingredientId !== latestItem.ingredientId ||
                                !poItem.conversionToBase.gt(0) || !poItem.unitPrice.gt(0) ||
                                receiveItem.receivedQuantity > poItem.quantityOrdered - poItem.quantityReceived) {
                                throw new HttpError(409, 'Lượng nhận vượt PO hoặc mặt hàng không thuộc PO.');
                            }
                            if (receiveItem.unitPrice !== undefined &&
                                !new Prisma.Decimal(receiveItem.unitPrice).equals(poItem.unitPrice)) {
                                throw new HttpError(409, 'Đơn giá nhận hàng khác PO; phải đối soát hóa đơn riêng.');
                            }
                            await tx.purchaseOrderItem.update({ where: { id: poItem.id },
                                data: { quantityReceived: { increment: receiveItem.receivedQuantity } } });
                        }
                        // PO is in supplier purchase units. Product PR and stock
                        // are in base inventory units; ingredient PR is in purchase units.
                        const factor = packaged && poItem ? poItem.conversionToBase : new Prisma.Decimal(1);
                        const prQuantity = factor.mul(receiveItem.receivedQuantity);
                        if (!prQuantity.isInteger() || !prQuantity.gt(0) || prQuantity.gt(2147483647))
                            throw new HttpError(409, 'Số lượng quy đổi nhận hàng không hợp lệ.');
                        const receivedPrQty = prQuantity.toNumber();
                        const effectiveUnitPrice = poItem?.unitPrice ?? toDecimal(receiveItem.unitPrice ?? 0);
                        if (!effectiveUnitPrice.isFinite() || !effectiveUnitPrice.gt(0))
                            throw new HttpError(400, 'Thiếu đơn giá thực nhận hợp lệ.');
                        const actualCost = effectiveUnitPrice.mul(receiveItem.receivedQuantity);
                        if (!receiveItem.batches?.length ||
                            receiveItem.batches.reduce((sum, b) => sum + b.quantity, 0) !== receiveItem.receivedQuantity)
                            throw new HttpError(400, 'Phải ghi đầy đủ lô và số lượng thực nhận.');
                        const codes = new Set<string>();
                        for (const batch of receiveItem.batches) {
                            const code = batch.batchCode?.trim();
                            if (code && codes.has(code)) throw new HttpError(400, 'Mã lô trùng trên cùng dòng nhận hàng.');
                            if (code) codes.add(code);
                            if (batch.expirationDate == null) {
                                if (packaged) throw new HttpError(400, 'Sản phẩm đóng gói cần hạn sử dụng.');
                                continue;
                            }
                            const day = batch.expirationDate.slice(0, 10);
                            const date = new Date(day + 'T00:00:00Z');
                            if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== day ||
                                !(Date.parse(batch.expirationDate) > Date.now()))
                                throw new HttpError(400, 'Hạn sử dụng của lô không hợp lệ hoặc đã hết hạn.');
                        }
                        totalReceivedAmountToIncrement = totalReceivedAmountToIncrement.add(actualCost);
                        if (!currentRequest || currentRequest.receivedAmount.add(totalReceivedAmountToIncrement).gte('1e10'))
                            throw new HttpError(400, 'Tổng giá trị nhận hàng vượt giới hạn lưu trữ.');

                        const currentQuantityReceived = latestItem.quantityReceived || 0;
                        const remaining = requestItem.quantity - currentQuantityReceived;

                        if (receivedPrQty > remaining) {
                            throw new Error('Số lượng nhận không được vượt quá số lượng còn lại của yêu cầu.');
                        }

                        await tx.purchaseRequestItem.update({
                            where: { id: requestItem.id },
                            data: {
                                quantityReceived: { increment: receivedPrQty },
                                // Agreed price is immutable; invoice discrepancies
                                // are captured via PurchaseInvoiceReconciliation.
                            }
                        });
                        // Allocate the same accepted quantity to source demand only;
                        // stock and ledger are written once, below, for the merged PR.
                        const sources = await tx.purchaseRequestItem.findMany({
                            where: { mergedIntoItemId: requestItem.id }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }]
                        });
                        if (sources.length) {
                            let unallocated = receivedPrQty;
                            for (const source of sources) {
                                const allocated = Math.min(unallocated, Math.max(0, source.quantity - source.quantityReceived));
                                if (allocated > 0) await tx.purchaseRequestItem.update({ where: { id: source.id },
                                    data: { quantityReceived: { increment: allocated } } });
                                unallocated -= allocated;
                            }
                            if (unallocated !== 0) throw new HttpError(409, 'Không thể phân bổ số lượng nhận về các PR nguồn.');
                        }

                        // Luồng Nguyên liệu mới (Ingredient)
                        if (requestItem.ingredientId && requestItem.ingredient) {
                            const ingId = requestItem.ingredientId;
                            await tx.$queryRaw`SELECT "id" FROM "Ingredient" WHERE "id" = ${ingId} FOR UPDATE`;
                            const currentIng = await tx.ingredient.findUnique({ where: { id: ingId } });
                            if (!currentIng) throw new Error('Không tìm thấy nguyên liệu.');

                            const supIng = request.supplier?.ingredients.find((si) => si.ingredientId === ingId);
                            const conversionQty = supIng
                                ? toDecimal(supIng.conversionQuantity, 1)
                                : new Prisma.Decimal(1);
                            const receivedUnit = poItem?.unit ?? supIng?.purchaseUnit ?? currentIng.baseUnit;
                            const targetUnit = supIng?.conversionTargetUnit || currentIng.baseUnit;

                            // Quy đổi về baseUnit của Ingredient
                            const singlePurchaseUnitInBase = poItem ? poItem.conversionToBase : convertToBaseQuantity(
                                conversionQty,
                                targetUnit,
                                currentIng.baseUnit
                            );
                            if (!currentIng.expiryClassification && currentIng.expiryClassificationRequired)
                                throw new HttpError(409, 'Cần phân loại hạn dùng trước khi nhận nguyên liệu.');
                            const totalImportBaseQty = singlePurchaseUnitInBase.mul(receiveItem.receivedQuantity);
                            if (!totalImportBaseQty.isFinite() || !totalImportBaseQty.gt(0) ||
                                totalImportBaseQty.gte('1e11') || currentIng.quantity.add(totalImportBaseQty).gte('1e11'))
                                throw new HttpError(400, 'Số lượng quy đổi không hợp lệ.');
                            const rawUnitCost = actualCost.div(totalImportBaseQty);
                            const unitCostPerBase = roundCost4(rawUnitCost);
                            if (unitCostPerBase.gte('1e14'))
                                throw new HttpError(400, 'Đơn giá quy đổi vượt giới hạn lưu trữ.');
                            const newMovingAvg = calculateMovingAverageCost(
                                currentIng.quantity, currentIng.costPerBaseUnit, totalImportBaseQty, rawUnitCost
                            );

                            for (const b of receiveItem.batches) {
                                const expiresAt = b.expirationDate ? new Date(b.expirationDate) : null;
                                if (!expiresAt && currentIng.expiryClassification === 'PERISHABLE')
                                    throw new HttpError(400, 'Nguyên liệu dễ hỏng cần hạn sử dụng.');
                                const batchBaseQty = singlePurchaseUnitInBase.mul(b.quantity);
                                if (!batchBaseQty.equals(roundQty3(batchBaseQty)))
                                    throw new HttpError(400, 'Số lượng lô vượt độ chính xác của đơn vị cơ sở.');
                                const batchTotalCost = roundMoney2(effectiveUnitPrice.mul(b.quantity));
                                const batchCode =
                                    b.batchCode?.trim() ||
                                    `${currentIng.sku}-${new Date().toISOString().slice(2, 10).replace(/-/g, '')}-${Math.floor(Math.random() * 9000 + 1000)}`;

                                const createdBatch = await tx.ingredientBatch.create({
                                    data: {
                                        ingredientId: currentIng.id,
                                        batchCode,
                                        quantityInitial: batchBaseQty,
                                        quantityRemaining: batchBaseQty,
                                        unitCost: unitCostPerBase,
                                        expirationDate: expiresAt,
                                        supplierId: request.supplierId,
                                        goodsReceiptId: goodsReceipt.id,
                                        purchaseRequestItemId: requestItem.id,
                                        receivedQty: roundQty3(toDecimal(b.quantity)),
                                        receivedUnit,
                                        note: input.note?.trim() || null
                                    }
                                });

                                await tx.inventoryTransaction.create({
                                    data: {
                                        ingredientId: currentIng.id,
                                        batchId: createdBatch.id,
                                        type: InventoryTransactionType.IMPORT,
                                        quantity: batchBaseQty,
                                        unitCost: unitCostPerBase,
                                        totalCost: batchTotalCost,
                                        referenceType: 'GoodsReceipt',
                                        referenceId: goodsReceipt.id,
                                        performedBy: userId,
                                        reason:
                                            input.note ??
                                            `Nhập lô nguyên liệu ${batchCode} từ yêu cầu ${request.requestNumber}`
                                    }
                                });
                            }

                            await tx.ingredient.update({
                                where: { id: currentIng.id },
                                data: {
                                    quantity: { increment: totalImportBaseQty },
                                    costPerBaseUnit: newMovingAvg,
                                    rowVersion: { increment: 1 }
                                }
                            });

                            affectedIngredientIds.add(currentIng.id);
                            continue;
                        }

                        // Packaged receipt: persist base-unit quantity and cost, using
                        // the immutable PO conversion rather than today's supplier mapping.
                        if (!latestItem.inventoryId) {
                            throw new Error('Purchase request item thiếu thông tin kho hoặc nguyên liệu.');
                        }
                        await tx.$queryRaw`SELECT id FROM "Inventory" WHERE id = ${latestItem.inventoryId} FOR UPDATE`;
                        const inventory = await tx.inventory.findUnique({ where: { id: latestItem.inventoryId },
                            include: { product: true, batches: true } });
                        if (!inventory || (latestItem.productId && latestItem.productId !== inventory.productId) ||
                            !inventory.product.isActive || inventory.product.requiresRecipe !== false || inventory.product.deletedAt || inventory.product.pendingDeleteUntil)
                            throw new HttpError(409, 'Kho sản phẩm đóng gói không còn khớp yêu cầu nhập.');
                        // A receipt can resolve a shortage of eligible stock, but
                        // must not conceal a pre-existing aggregate/lot mismatch.
                        if (inventory.batches.reduce((sum, lot) => sum + lot.quantity, 0) !== inventory.quantity ||
                            inventory.reservedStock < 0 || inventory.batches.some(lot => lot.quantity < 0) ||
                            inventory.quantity + receivedPrQty > 2147483647)
                            throw new HttpError(409, 'Tồn tổng và tổng lô chưa hợp lệ; cần đối chiếu trước khi nhận.');
                        await tx.inventory.update({
                            where: { id: inventory.id },
                            data: { quantity: { increment: receivedPrQty } }
                        });

                        const incomingCost = actualCost.div(receivedPrQty);
                        const costPrice = calculateMovingAverageCost(
                            inventory.quantity, inventory.product.costPrice, receivedPrQty, incomingCost
                        );
                        await tx.product.update({
                            where: { id: inventory.productId, requiresRecipe: false }, data: { costPrice }
                        });
                        const unitCostLegacy = roundCost4(incomingCost);

                        if (receiveItem.batches && receiveItem.batches.length > 0) {
                            for (const b of receiveItem.batches) {
                                if (!b.expirationDate) throw new HttpError(400, 'Sản phẩm đóng gói cần hạn sử dụng.');
                                const expiry = new Date(b.expirationDate);
                                const converted = factor.mul(b.quantity);
                                if (!Number.isFinite(expiry.getTime()) || expiry.getTime() <= Date.now() ||
                                    !converted.isInteger() || !converted.gt(0) || converted.gt(2147483647))
                                    throw new HttpError(400, 'Lô sản phẩm phải có HSD tương lai và số lượng quy đổi nguyên dương.');
                                const batchQty = converted.toNumber();
                                let batchCode = b.batchCode;
                                if (!batchCode) {
                                    const dateStr = new Date().toISOString().slice(2, 10).replace(/-/g, '');
                                    const prefix = `BATCH_${dateStr}_`;

                                    if (batchCounters[inventory.id] === undefined) {
                                        const existingBatches = await tx.inventoryBatch.findMany({
                                            where: { inventoryId: inventory.id, batchCode: { startsWith: prefix } },
                                            select: { batchCode: true }
                                        });
                                        let maxNum = 0;
                                        for (const eb of existingBatches) {
                                            const parts = eb.batchCode.split('_');
                                            if (parts.length >= 3) {
                                                const num = parseInt(parts[2]!, 10);
                                                if (!isNaN(num)) maxNum = Math.max(maxNum, num);
                                            }
                                        }
                                        batchCounters[inventory.id] = maxNum + 1;
                                    } else {
                                        batchCounters[inventory.id]!++;
                                    }

                                    const seqStr = String(batchCounters[inventory.id]).padStart(3, '0');
                                    batchCode = `${prefix}${seqStr}`;
                                }
                                const matchingBatches = await tx.inventoryBatch.findMany({
                                    where: { inventoryId: inventory.id, batchCode }
                                });
                                const existingBatch = matchingBatches[0];
                                if (matchingBatches.length > 1 || existingBatch && existingBatch.expirationDate.getTime() !== expiry.getTime())
                                    throw new HttpError(409, 'Mã lô đã tồn tại với hạn sử dụng khác hoặc không xác định duy nhất.');
                                let batchId = '';
                                if (existingBatch) {
                                    await tx.inventoryBatch.update({
                                        where: { id: existingBatch.id },
                                        data: { quantity: { increment: batchQty } }
                                    });
                                    batchId = existingBatch.id;
                                } else {
                                    const newBatch = await tx.inventoryBatch.create({
                                        data: {
                                            inventoryId: inventory.id,
                                            batchCode,
                                            quantity: batchQty,
                                            expirationDate: expiry
                                        }
                                    });
                                    batchId = newBatch.id;
                                }
                                await tx.inventoryTransaction.create({
                                    data: {
                                        productId: inventory.productId,
                                        performedBy: userId,
                                        type: InventoryTransactionType.IMPORT,
                                        quantity: batchQty,
                                        unitCost: unitCostLegacy,
                                        totalCost: roundMoney2(effectiveUnitPrice.mul(b.quantity)),
                                        referenceType: 'GoodsReceipt',
                                        referenceId: goodsReceipt.id,
                                        reason: input.note ?? `Nhập lô ${batchCode} từ yêu cầu ${request.requestNumber}`,
                                        legacyBatchId: batchId
                                    }
                                });
                            }
                        }
                    }

                    for (const ingId of affectedIngredientIds) {
                        await recalculateCostsForIngredient(ingId, tx);
                    }

                    const allItems = await tx.purchaseRequestItem.findMany({ where: { requestId: request.id } });
                    let allItemsFullyReceived = true;
                    for (const item of allItems) {
                        if (item.quantityReceived < item.quantity) {
                            allItemsFullyReceived = false;
                            break;
                        }
                    }

                    const newStatus = allItemsFullyReceived
                        ? PurchaseRequestStatus.RECEIVED
                        : currentRequest?.status || PurchaseRequestStatus.SENT;

                    if (po) {
                        const poItems = await tx.purchaseOrderItem.findMany({ where: { purchaseOrderId: po.id } });
                        const finished = poItems.every(item => item.quantityReceived >= item.quantityOrdered);
                        const partial = poItems.some(item => item.quantityReceived > 0);
                        await tx.purchaseOrder.update({ where: { id: po.id },
                            data: { status: finished ? 'RECEIVED' : partial ? 'PARTIALLY_RECEIVED' : 'CONFIRMED' } });
                    }

                    const updated = await tx.purchaseRequest.update({
                        where: { id: request.id },
                        data: {
                            status: newStatus,
                            receivedAt: new Date(),
                            receivedAmount: { increment: roundMoney2(totalReceivedAmountToIncrement) }
                        },
                        include: purchaseInclude
                    });
                    return { ...updated, receiptId: goodsReceipt.id };
                }, { timeout: 25000 });
            } catch (error) {
                lastError = error;
                const errorRecord = error !== null && typeof error === 'object' ? error : {};
                const message = 'message' in errorRecord && typeof errorRecord.message === 'string' ? errorRecord.message : undefined;
                const duplicate = 'code' in errorRecord && errorRecord.code === 'P2002';
                if (duplicate || message?.includes('Unique constraint failed')) {
                    retries++;
                    if (retries >= 3) {
                        throw new Error(`Đã thử tạo mã lô 3 lần nhưng vẫn bị trùng. Vui lòng thử lại sau. (Lỗi: ${message})`);
                    }
                    await new Promise((res) => setTimeout(res, 100 * retries));
                } else {
                    throw error;
                }
            }
        }
        throw lastError;
    },

    async delete(id: string): Promise<PurchaseRequestRecord> {
        return prisma.purchaseRequest.delete({ where: { id }, include: purchaseInclude });
    }
};
