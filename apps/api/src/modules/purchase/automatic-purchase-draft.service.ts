import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { Prisma, prisma,
    lockInventoryAlertClaim, packagedStockBalance, computeLiveReconciliationStateVersion,
    type InventoryBusinessEvent, type PurchaseReconciliationDecision, type PurchaseReconciliationDataCompleteness } from '@cafe-project/database';
import { z } from 'zod';
import { HttpError } from '../../common/http-error';
import { lockAutomaticIngredientSource,
    lockProductPurchaseSource } from './purchase-need.guard';
import {
    assessItemReplenishment, createUnifiedPurchaseRequests, candidateTerms,
    calculateVerifiedReplenishmentDemand,
    isValidPackConversion
} from './purchase-intelligence.service';
import { currentSupplyEvidence } from '../supplier/supplier-supply-evidence.service';

const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9:_-]{0,119}$/);
export const automaticDraftSchema = z.strictObject({
    actorId: id, auditId: id, itemType: z.enum(['INGREDIENT', 'PRODUCT']), itemId: id,
    planHash: z.string().regex(/^[a-f0-9]{64}$/), actionGraphId: z.string().regex(/^[a-f0-9]{64}$/)
});
type Input = z.infer<typeof automaticDraftSchema>;
type Authority = { scanSessionId?: string;
    system?: { attempt: string; event?: InventoryBusinessEvent } };
const sha = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const selectedNativeSchema = z.object({
    httpStatus: z.literal(200), finishReason: z.literal('tool_calls'), toolCallsCount: z.literal(1),
    toolsExposed: z.array(z.string()).min(1).max(7), nativeToolCallId: z.string().regex(/^[\w-]{1,120}$/),
    validatedArguments: z.record(z.string(), z.string()), argumentsValidation: z.literal('PASS')
});
const readyPlanSchema = z.object({
    itemType: z.enum(['INGREDIENT', 'PRODUCT']), itemId: id, capturedAt: z.iso.datetime(),
    policy: z.literal('VERIFIED_THRESHOLD_REVIEW_V1'), decision: z.literal('READY'), reason: z.null(),
    requests: z.array(z.unknown()).length(0), plan: z.object({
        planHash: z.string().regex(/^[a-f0-9]{64}$/), supplierId: id, supplierName: z.string(),
        quantity: z.number().int().positive(), unitPrice: z.string().regex(/^\d+\.\d{2}$/),
        quantityBasis: z.enum(['PURCHASE_PACK', 'INVENTORY_UNIT']), notes: z.string().max(4000)
    })
});
const eventSchema = z.object({ node: z.string(), status: z.string(), tool: z.string().optional(),
    nativeSelection: selectedNativeSchema.optional(), purchasePlan: z.unknown().optional() });
const decimal = z.string().regex(/^\d+(\.\d+)?$/);
const auditSchema = z.object({
    graphId: z.string().regex(/^[a-f0-9]{64}$/), requestId: z.uuid(), scanSessionId: z.string(),
    status: z.literal('SUCCEEDED'), checkpointDurable: z.literal(true),
    readOnly: z.literal(true), inventoryObservationOnly: z.literal(true),
    approvalOrPurchaseAttempted: z.literal(false), purchasePlan: readyPlanSchema,
    perception: z.array(z.object({ ingredientId: id, rowVersion: z.number().int(),
        movementCursor: decimal, availableQuantity: decimal, thresholdQuantity: decimal })).optional(),
    productEvidence: z.array(z.object({ productId: id, inventoryId: id, physical: z.number().int(),
        reserved: z.number().int(), usable: z.number().int(), minThreshold: z.number().int(), unit: z.string() })).optional()
});
const blocked = (code: string, message: string): never => { throw new HttpError(409, message, code); };
const parseJson = (value: string | null | undefined, maxBytes: number): unknown => {
    if (!value || Buffer.byteLength(value, 'utf8') > maxBytes)
        return blocked('GRAPH_EVIDENCE_UNVERIFIED', 'Không có bằng chứng phân tích Agent hợp lệ.');
    try { return JSON.parse(value); }
    catch { return blocked('GRAPH_EVIDENCE_UNVERIFIED', 'Bằng chứng Agent không đọc được.'); }
};

// The Agent isolates new scan/action runs; existing runs remain on the
// legacy checkpoint. Never fall back when a scoped row exists but is invalid.
async function readGraphCheckpoint(tx: Prisma.TransactionClient, graphId: string) {
    const baseKey = process.env.AGENT_GRAPH_PG_CHECKPOINT_KEY || 'agent.workflow.checkpoint.v1';
    if (!/^agent\.workflow\.checkpoint\.v1(?:\.[a-zA-Z0-9-]{1,100})?$/.test(baseKey) ||
        !/^[a-f0-9]{64}$/.test(graphId))
        return blocked('GRAPH_CHECKPOINT_INVALID', 'Checkpoint của Agent không hợp lệ.');
    const scoped = await tx.systemSetting.findUnique({ where: { key: baseKey + '.run.' + graphId } });
    const checkpoint = scoped ?? await tx.systemSetting.findUnique({ where: { key: baseKey } });
    const rawCheckpoint = parseJson(checkpoint?.value, 8 * 1024 * 1024);
    const envelope = z.object({ version: z.literal(1), digest: z.string(),
        state: z.object({ graphRuns: z.record(z.string(), z.unknown()) }).passthrough() })
        .safeParse(rawCheckpoint);
    const original = rawCheckpoint as { state?: unknown };
    if (!envelope.success || sha(original.state) !== envelope.data.digest)
        return blocked('GRAPH_CHECKPOINT_INVALID', 'Checkpoint của Agent không hợp lệ.');
    return envelope.data.state.graphRuns[graphId];
}

const validPack = isValidPackConversion;

async function calculateDemand(
    tx: Prisma.TransactionClient,
    itemType: Input['itemType'],
    itemId: string,
    available: Prisma.Decimal,
    threshold: Prisma.Decimal,
    leadTimeDays: number,
    eligibleInbound: Prisma.Decimal = new Prisma.Decimal(0)
) {
    const result = await calculateVerifiedReplenishmentDemand(
        tx, itemType, itemId, available, threshold, eligibleInbound, leadTimeDays
    );
    return {
        gross: result.netReplenishmentBase,
        rate: result.dailyRate,
        forecast: result.demandDuringHorizon,
        horizon: result.horizonDays,
        hasHistory: result.hasHistory,
        notes: result.notes
    };
}

async function supplierReview(tx: Prisma.TransactionClient, itemType: Input['itemType'], itemId: string,
    mapping: { id: string; supplierId: string; updatedAt: Date }, packs: number,
    purchasedBase: Prisma.Decimal, rate: Prisma.Decimal, reviewOnly: boolean) {
    const evidence = await currentSupplyEvidence(tx, { mappingId: mapping.id, itemType, itemId,
        supplierId: mapping.supplierId, mappingUpdatedAt: mapping.updatedAt }, new Date());
    const quote = evidence.confirmation;
    if (!quote || quote.minimumShelfLifeDays === null)
        return ' Chưa có xác nhận cung ứng còn hiệu lực hoặc hạn sử dụng; ADMIN cần kiểm tra trước khi duyệt/đặt hàng.';
    const insufficient = quote.availablePacks < packs;
    const expiryRisk = rate.gt(0) && purchasedBase.gt(rate.mul(quote.minimumShelfLifeDays));
    if (!reviewOnly && (insufficient || expiryRisk))
        return blocked(insufficient ? 'DRAFT_SUPPLIER_CAPACITY' : 'DRAFT_SHELF_LIFE_RISK',
            insufficient ? 'Nhà cung cấp chưa đáp ứng số lượng cần nhập.' : 'Lượng nhập có nguy cơ không dùng hết trước hạn.');
    return ` Xác nhận cung ứng do ADMIN ghi nhận: ${quote.availablePacks} gói, ngày giao ${quote.deliveryAt ?? 'chưa xác định'}, HSD tối thiểu ${quote.minimumShelfLifeDays} ngày.${insufficient ? ' Số lượng cung ứng chưa đủ.' : ''}${expiryRisk ? ' Có rủi ro dư thừa trước hạn.' : ''}`;
}

type ExistingDemandAssessment = {
    valid: boolean;
    available: Prisma.Decimal;
    threshold: Prisma.Decimal;
    grossDemandBase: Prisma.Decimal;
    suggestedPackBase: Prisma.Decimal;
    baseUnit: string;
    hasHistory: boolean;
    supplierAvailable: boolean;
    supplierMissingCode: string | null;
    dataCompleteness: PurchaseReconciliationDataCompleteness;
    notes: string;
};

/**
 * Separates demand evaluation from supplier-terms verification so existing PRs
 * (including preliminary PRs without an active supplier) can still be reconciled.
 */
async function assessExistingDemand(
    tx: Prisma.TransactionClient,
    itemType: Input['itemType'],
    itemId: string
): Promise<ExistingDemandAssessment> {
    if (itemType === 'INGREDIENT') {
        const row = await tx.ingredient.findUnique({ where: { id: itemId }, include: { batches: true } });
        if (!row || !row.isActive || row.deletedAt) {
            return blocked('DRAFT_PRODUCT_INVALID', 'Nguyên liệu không còn hợp lệ để đối soát.');
        }
        const now = new Date();
        const zero = new Prisma.Decimal(0);
        const physical = row.batches.reduce((n, b) => n.plus(b.quantityRemaining), zero);
        const usable = row.batches
            .filter(b => b.qualityStatus === 'AVAILABLE' && (!b.expirationDate || b.expirationDate > now))
            .reduce((n, b) => n.plus(b.quantityRemaining), zero);
        const available = usable.minus(row.reserved);
        const valid = physical.eq(row.quantity) && row.reserved.gte(0) && available.gte(0) &&
            !row.batches.some(b => b.quantityRemaining.lt(0));
        const threshold = row.minThreshold;
        const links = await tx.supplierIngredient.findMany({
            where: { ingredientId: row.id, supplier: { status: 'ACTIVE', deletedAt: null } },
            orderBy: [{ isPreferred: 'desc' }, { pricePerBaseUnit: 'asc' }, { leadTimeDays: 'asc' }, { id: 'asc' }]
        });
        const link = links.find(l => l.conversionTargetUnit === row.baseUnit &&
            validPack(l.purchaseUnit, row.baseUnit, l.conversionQuantity, false) &&
            l.pricePerBaseUnit.gt(0) && l.minOrderQuantity > 0);
        const supplierAvailable = Boolean(link);
        const supplierMissingCode = link ? null : (links.length ? 'DRAFT_SUPPLIER_TERMS_INVALID' : 'DRAFT_SUPPLIER_MISSING');
        const leadTimeDays = link ? link.leadTimeDays : 0;
        const demand = await calculateDemand(tx, itemType, itemId, available, threshold, leadTimeDays);
        const quantityPacks = demand.gross.gt(0) && link
            ? Math.max(link.minOrderQuantity, demand.gross.div(link.conversionQuantity).ceil().toNumber())
            : 0;
        const suggestedPackBase = demand.gross.lte(0)
            ? new Prisma.Decimal(0)
            : link
                ? link.conversionQuantity.mul(quantityPacks)
                : demand.gross;
        const dataCompleteness: PurchaseReconciliationDataCompleteness = !valid
            ? 'INCOMPLETE'
            : !demand.hasHistory && !supplierAvailable
                ? 'PRELIMINARY_NO_HISTORY_AND_NO_SUPPLIER'
                : !demand.hasHistory
                    ? 'PRELIMINARY_NO_SALES_HISTORY'
                    : !supplierAvailable
                        ? 'PRELIMINARY_NO_SUPPLIER'
                        : 'COMPLETE';
        const supplierNote = link
            ? ` Quy cách/MOQ NCC: ${quantityPacks} ${link.purchaseUnit} = ${suggestedPackBase} ${row.baseUnit}.` +
                await supplierReview(tx, itemType, itemId, link, quantityPacks, suggestedPackBase, demand.rate, true)
            : ' Chưa có nhà cung cấp đủ điều kiện (quy cách/MOQ/báo giá); kết quả đối soát nhu cầu là sơ bộ theo tồn kho và lịch sử tiêu thụ, cần ADMIN xác minh.';
        return {
            valid,
            available,
            threshold,
            grossDemandBase: demand.gross,
            suggestedPackBase,
            baseUnit: row.baseUnit,
            hasHistory: demand.hasHistory,
            supplierAvailable,
            supplierMissingCode,
            dataCompleteness,
            notes: demand.notes + supplierNote
        };
    }

    const inv = await tx.inventory.findUnique({
        where: { productId: itemId },
        include: { product: true, batches: true }
    });
    if (!inv || inv.productId !== itemId || inv.product.requiresRecipe ||
        !inv.product.isActive || inv.product.deletedAt || inv.product.pendingDeleteUntil) {
        return blocked('DRAFT_PRODUCT_INVALID', 'Sản phẩm đóng gói không còn hợp lệ.');
    }
    const balance = packagedStockBalance(inv);
    const available = new Prisma.Decimal(balance.available);
    const threshold = new Prisma.Decimal(inv.minThreshold);
    const links = await tx.supplierProduct.findMany({
        where: { productId: inv.productId, supplier: { status: 'ACTIVE', deletedAt: null } },
        orderBy: [{ isPreferred: 'desc' }, { price: 'asc' }, { leadTimeDays: 'asc' }, { id: 'asc' }]
    });
    const link = links.find(l => l.purchaseUnit && l.conversionTargetUnit === inv.unit &&
        Number.isSafeInteger(l.conversionQuantity) &&
        validPack(l.purchaseUnit, inv.unit, new Prisma.Decimal(l.conversionQuantity!), true) &&
        l.price.gt(0) && l.minOrderQuantity > 0);
    const supplierAvailable = Boolean(link);
    const supplierMissingCode = link ? null : (links.length ? 'DRAFT_SUPPLIER_TERMS_INVALID' : 'DRAFT_SUPPLIER_MISSING');
    const leadTimeDays = link ? link.leadTimeDays : 0;
    const demand = await calculateDemand(tx, itemType, itemId, available, threshold, leadTimeDays);
    let suggestedPackBase = new Prisma.Decimal(0);
    let supplierNote: string;
    if (link) {
        const pack = link.conversionQuantity!;
        const rawNeed = demand.gross.gt(0) ? Math.max(demand.gross.toNumber(), link.minOrderQuantity) : 0;
        const qty = rawNeed > 0 ? Math.ceil(rawNeed / pack) * pack : 0;
        suggestedPackBase = new Prisma.Decimal(qty);
        supplierNote = ` Quy cách/MOQ NCC: ${qty / pack} ${link.purchaseUnit} = ${qty} ${inv.unit}.` +
            await supplierReview(tx, itemType, itemId, link, qty / pack, suggestedPackBase, demand.rate, true);
    } else {
        suggestedPackBase = demand.gross.gt(0) ? demand.gross : new Prisma.Decimal(0);
        supplierNote = ' Chưa có nhà cung cấp đủ điều kiện (quy cách/MOQ/báo giá); kết quả đối soát nhu cầu là sơ bộ theo tồn kho cơ sở, cần ADMIN xác minh.';
    }
    const dataCompleteness: PurchaseReconciliationDataCompleteness = !balance.valid
        ? 'INCOMPLETE'
        : !demand.hasHistory && !supplierAvailable
            ? 'PRELIMINARY_NO_HISTORY_AND_NO_SUPPLIER'
            : !demand.hasHistory
                ? 'PRELIMINARY_NO_SALES_HISTORY'
                : !supplierAvailable
                    ? 'PRELIMINARY_NO_SUPPLIER'
                    : 'COMPLETE';
    return {
        valid: balance.valid,
        available,
        threshold,
        grossDemandBase: demand.gross,
        suggestedPackBase,
        baseUnit: inv.unit,
        hasHistory: demand.hasHistory,
        supplierAvailable,
        supplierMissingCode,
        dataCompleteness,
        notes: demand.notes + supplierNote
    };
}

async function evaluateMultiItemPrCancelEligibility(
    tx: Prisma.TransactionClient,
    purchaseRequestId: string,
    currentItemType: Input['itemType'],
    currentItemId: string
): Promise<{ multiItemPr: boolean; canCancelEntirePr: boolean; otherItemsNeedingRestock: number }> {
    const allItems = await tx.purchaseRequestItem.findMany({
        where: { requestId: purchaseRequestId },
        select: { id: true, ingredientId: true, productId: true, inventory: { select: { productId: true } } }
    });
    if (allItems.length <= 1) {
        return { multiItemPr: false, canCancelEntirePr: true, otherItemsNeedingRestock: 0 };
    }
    let otherItemsNeedingRestock = 0;
    for (const item of allItems) {
        const otherType: Input['itemType'] = item.ingredientId ? 'INGREDIENT' : 'PRODUCT';
        const otherId = item.ingredientId ?? item.productId ?? item.inventory?.productId;
        if (!otherId) {
            otherItemsNeedingRestock++;
            continue;
        }
        if (otherType === currentItemType && otherId === currentItemId) continue;
        try {
            const otherAssessment = await assessExistingDemand(tx, otherType, otherId);
            if (!otherAssessment.valid || otherAssessment.grossDemandBase.gt(0)) {
                otherItemsNeedingRestock++;
            }
        } catch {
            otherItemsNeedingRestock++;
        }
    }
    return {
        multiItemPr: true,
        canCancelEntirePr: otherItemsNeedingRestock === 0,
        otherItemsNeedingRestock
    };
}

/** Preview only: same locks, terms and shortage policy as the canonical PENDING writer.
 * No purchase request, approval, supplier order or inventory mutation. */
export async function readAutomaticPurchasePlan(itemType: Input['itemType'], itemId: string) {
    return await prisma.$transaction(async tx => {
        const capturedAt = new Date().toISOString();
        const base = { itemType, itemId, capturedAt, policy: 'VERIFIED_THRESHOLD_REVIEW_V1' as const };
        let inventoryId: string | undefined;
        if (itemType === 'INGREDIENT') {
            await lockAutomaticIngredientSource(tx, itemId);
        } else {
            const inventory = await tx.inventory.findUnique({ where: { productId: itemId },
                select: { id: true, product: { select: { isActive: true, requiresRecipe: true, deletedAt: true, pendingDeleteUntil: true } } } });
            if (!inventory || !inventory.product.isActive || inventory.product.requiresRecipe ||
                inventory.product.deletedAt || inventory.product.pendingDeleteUntil)
                throw new HttpError(404, 'Không tìm thấy kho sản phẩm đóng gói hợp lệ.');
            inventoryId = inventory.id;
            await lockProductPurchaseSource(tx, inventoryId);
        }
        const scope = itemType === 'INGREDIENT' ? { ingredientId: itemId } :
            { OR: [{ productId: itemId }, { inventoryId }] };
        const rows = await tx.purchaseRequestItem.findMany({
            where: { ...scope, request: { status: { in: ['PENDING', 'APPROVED', 'SENT'] } } },
            select: { quantity: true, quantityReceived: true, unitPrice: true,
                request: { select: { id: true, requestNumber: true, status: true, supplierId: true,
                    updatedAt: true, aiGenerated: true } },
                purchaseOrderItems: { select: { quantityOrdered: true, quantityReceived: true, conversionToBase: true,
                    purchaseOrder: { select: { id: true, status: true, confirmedAt: true, supplierId: true, confirmationReference: true } } } }
            }, orderBy: { id: 'asc' }, take: 101 });
        if (rows.length > 100)
            return { ...base, decision: 'BLOCKED' as const, reason: 'REQUEST_LIMIT_EXCEEDED', requests: [], plan: null };
        const requests = rows.map(row => ({ ...row.request, updatedAt: row.request.updatedAt.toISOString(),
            quantity: row.quantity, quantityReceived: row.quantityReceived, unitPrice: row.unitPrice?.toString() ?? null }));
        if (requests.length) {
            // An existing PR is a review, never an automatic second PR or an
            // overwrite of ADMIN-approved quantity. Historical PO conversions
            // are used; current catalog conversion cannot replace them.
            const existing = { ...base, decision: 'EXISTING' as const, reason: 'ACTIVE_REQUEST_EXISTS', requests, plan: null };
            const primaryRequest = rows[0]!.request;
            try {
                const assessment = await assessExistingDemand(tx, itemType, itemId);
                const gross = assessment.grossDemandBase;
                const unit = assessment.baseUnit;
                const suggestedBase = gross.toString();
                const suggestedPackBase = assessment.suggestedPackBase;
                const summary = `Nhu cầu nhập tính lại: ${suggestedBase} ${unit}. `;
                const orders = rows.flatMap(row => row.purchaseOrderItems).filter(line =>
                    !['REJECTED', 'CANCELLED', 'COMPLETED'].includes(line.purchaseOrder.status) && line.quantityOrdered > line.quantityReceived);
                const hasAnyActivePo = rows.some(row =>
                    row.purchaseOrderItems.some(line => !['REJECTED', 'CANCELLED', 'COMPLETED'].includes(line.purchaseOrder.status)));
                const hasNonPendingPr = requests.some(request => request.status !== 'PENDING');

                // PR without an active PO is a planned commitment, not inbound stock.
                // Product PR quantities are inventory units; ingredient PRs are packs.
                let planned = new Prisma.Decimal(0);
                let plannedKnown = true;
                for (const row of rows) {
                    if (row.purchaseOrderItems.some(line => !['REJECTED', 'CANCELLED', 'COMPLETED'].includes(line.purchaseOrder.status))) continue;
                    const outstanding = Math.max(0, row.quantity - row.quantityReceived);
                    if (itemType === 'PRODUCT') { planned = planned.add(outstanding); continue; }
                    const mapping = row.request.supplierId ? await tx.supplierIngredient.findFirst({ where: {
                        ingredientId: itemId, supplierId: row.request.supplierId
                    }, select: { conversionQuantity: true, conversionTargetUnit: true, purchaseUnit: true } }) : null;
                    if (!mapping || mapping.conversionTargetUnit !== unit || !validPack(mapping.purchaseUnit, unit, mapping.conversionQuantity, false)) {
                        plannedKnown = false; continue;
                    }
                    planned = planned.add(mapping.conversionQuantity.mul(outstanding));
                }

                let inbound = new Prisma.Decimal(0);
                let inboundKnown = true;
                let inboundConfirmed = false;
                if (orders.length) {
                    let verified = true;
                    for (const line of orders) {
                        const po = line.purchaseOrder;
                        if (!line.conversionToBase.gt(0) || line.quantityReceived < 0) {
                            verified = false;
                            inboundKnown = false;
                            continue;
                        }
                        const outstanding = new Prisma.Decimal(line.quantityOrdered - line.quantityReceived).mul(line.conversionToBase);
                        inbound = inbound.add(outstanding);
                        if (!['CONFIRMED', 'PARTIALLY_RECEIVED'].includes(po.status) || !po.confirmedAt || !po.confirmationReference) {
                            verified = false;
                            continue;
                        }
                        const quote = await tx.supplierSupplyEvidence.findFirst({ where: {
                            itemType, itemId, supplierId: po.supplierId, kind: 'CONFIRMATION',
                            evidenceReference: po.confirmationReference, recordedAt: { lte: po.confirmedAt },
                            validUntil: { gte: po.confirmedAt }
                        }, orderBy: { recordedAt: 'desc' } });
                        if (!quote?.deliveryAt || quote.deliveryAt <= new Date(capturedAt) ||
                            quote.minimumShelfLifeDays === null || quote.availablePacks === null ||
                            itemType === 'INGREDIENT' && quote.availablePacks < line.quantityOrdered)
                            verified = false;
                    }
                    inboundConfirmed = verified && inboundKnown;
                }

                const multiCheck = (!hasAnyActivePo && !hasNonPendingPr && gross.eq(0))
                    ? await evaluateMultiItemPrCancelEligibility(tx, primaryRequest.id, itemType, itemId)
                    : { multiItemPr: false, canCancelEntirePr: false, otherItemsNeedingRestock: 0 };

                let decision: PurchaseReconciliationDecision;
                let canCancelEntirePr = false;
                let recommendedQuantityBase: string | null = null;
                let decisionReason: string;

                const preliminaryCaveat = assessment.dataCompleteness === 'PRELIMINARY_NO_HISTORY_AND_NO_SUPPLIER'
                    ? ' (Kết quả sơ bộ: chưa có lịch sử tiêu thụ thực tế và chưa có NCC hợp lệ, cần ADMIN xác minh).'
                    : assessment.dataCompleteness === 'PRELIMINARY_NO_SALES_HISTORY'
                        ? ' (Kết quả sơ bộ: chưa có lịch sử tiêu thụ thực tế, đánh giá theo thiếu hụt cơ sở, cần ADMIN xác minh).'
                        : assessment.dataCompleteness === 'PRELIMINARY_NO_SUPPLIER'
                            ? ' (Kết quả sơ bộ: chưa có NCC/MOQ hợp lệ, cần ADMIN xác minh).'
                            : '';

                if (!assessment.valid) {
                    decision = 'REVIEW';
                    decisionReason = 'Dữ liệu tồn kho và lô hàng chưa nhất quán; cần ADMIN đối soát trước khi quyết định về PR.';
                } else if (hasAnyActivePo || hasNonPendingPr) {
                    decision = 'REVIEW';
                    decisionReason = hasAnyActivePo
                        ? `PR đã liên kết với PO đang xử lý (đang về ${inboundKnown ? `${inbound} ${unit}` : 'chưa rõ quy đổi'}); chỉ đề xuất ADMIN đối soát, không tự hủy PR/PO.`
                        : `PR đang ở trạng thái ${primaryRequest.status} (không phải PENDING); chỉ đề xuất ADMIN xem xét đối soát, không tự hủy.`;
                } else if (new Set(rows.map(row => row.request.id)).size > 1) {
                    decision = 'REVIEW';
                    decisionReason = 'Nhiều PR đang mở. ADMIN cần kiểm tra quy cách, MOQ và phân bổ theo từng PR trước khi điều chỉnh: ' +
                        requests.map(r => r.requestNumber).join(', ');
                } else if (!plannedKnown) {
                    decision = 'REVIEW';
                    decisionReason = 'Chưa đủ thông tin quy đổi của PR đang mở; ADMIN cần đối chiếu trước khi điều chỉnh.';
                } else if (gross.eq(0)) {
                    recommendedQuantityBase = '0';
                    if (multiCheck.canCancelEntirePr) {
                        decision = 'CANCEL';
                        canCancelEntirePr = true;
                        decisionReason = `Tồn khả dụng ${assessment.available} ${unit}, ngưỡng tối thiểu ${assessment.threshold} ${unit}, nhu cầu bổ sung tính lại bằng 0 ${unit}. PR đang ở trạng thái PENDING và không có PO liên kết; đề xuất ADMIN xác nhận hủy PR.${preliminaryCaveat}`;
                    } else {
                        decision = 'DECREASE';
                        canCancelEntirePr = false;
                        decisionReason = `Mặt hàng này không còn nhu cầu bổ sung (0 ${unit}), nhưng PR gồm nhiều mặt hàng và còn ${multiCheck.otherItemsNeedingRestock} mặt hàng khác đang cần nhập; không hủy toàn bộ PR, đề xuất giảm hoặc xem xét loại bỏ dòng hàng này.${preliminaryCaveat}`;
                    }
                } else {
                    recommendedQuantityBase = suggestedPackBase.toString();
                    const delta = suggestedPackBase.sub(planned);
                    if (delta.lt(0)) {
                        decision = 'DECREASE';
                        decisionReason = `Nhu cầu bổ sung tính lại là ${suggestedPackBase} ${unit}, nhỏ hơn lượng PR đang mở (${planned} ${unit}); đề xuất giảm ${delta.abs()} ${unit}.${preliminaryCaveat}`;
                    } else if (delta.gt(0)) {
                        decision = 'INCREASE';
                        decisionReason = `Nhu cầu bổ sung tính lại là ${suggestedPackBase} ${unit}, lớn hơn lượng PR đang mở (${planned} ${unit}); đề xuất tăng thêm ${delta} ${unit}.${preliminaryCaveat}`;
                    } else {
                        decision = 'KEEP';
                        decisionReason = `Nhu cầu bổ sung tính lại (${suggestedPackBase} ${unit}) khớp với lượng PR đang mở (${planned} ${unit}); đề xuất giữ nguyên yêu cầu.${preliminaryCaveat}`;
                    }
                }

                const compare = (target: Prisma.Decimal) => {
                    if (!plannedKnown) return 'Chưa đủ thông tin quy đổi của PR đang mở; ADMIN cần đối chiếu trước khi điều chỉnh.';
                    const delta = target.sub(planned);
                    return `PR chưa có PO còn ${planned} ${unit}${itemType === 'INGREDIENT' ? ' (ước tính theo quy cách hiện tại, cần xác nhận)' : ''}. ` +
                        (delta.gt(0) ? `Đề xuất tăng nhu cầu thêm ${delta} ${unit}.` : delta.lt(0) ?
                            (target.eq(0) && canCancelEntirePr ? `Đề xuất hủy yêu cầu nhập hàng (nhu cầu mới bằng 0 ${unit}).` : `Đề xuất giảm nhu cầu ${delta.abs()} ${unit}.`)
                            : 'Đề xuất giữ nguyên nhu cầu đang mở.');
                };

                let message: string;
                if (orders.length) {
                    const remaining = Prisma.Decimal.max(0, gross.sub(inbound));
                    message = !inboundKnown ? summary + 'Chưa đủ dữ liệu quy đổi PO để xác định lượng đang về; ADMIN cần đối chiếu trước khi quyết định. ' +
                        `Nếu PO không về kịp: ${compare(gross)} Không tự thay đổi PR/PO đã duyệt.` :
                        summary + `Đơn đã đặt còn ${inbound} ${unit} theo lượng chưa nhận và quy đổi PO. ` +
                        (inboundConfirmed ? `Nếu hàng về kịp nhu cầu và đủ HSD, đề xuất bổ sung ${remaining} ${unit}.` :
                            `Chưa đủ bằng chứng hàng về kịp và đủ HSD. Nếu toàn bộ ${inbound} ${unit} đáp ứng điều kiện, lượng bổ sung dự kiến ${remaining} ${unit}; ADMIN cần đối chiếu trước.`) +
                        ` Nếu PO về đúng kế hoạch: ${compare(remaining)} Nếu PO không về kịp: ${compare(gross)} Không tự thay đổi PR/PO đã duyệt.`;
                } else if (hasNonPendingPr) {
                    message = summary + compare(suggestedPackBase) + ` PR đã duyệt hoặc gửi; đề nghị ADMIN xem xét lại nhu cầu ${suggestedPackBase} ${unit}. Không tự thay đổi PR đã duyệt.`;
                } else if (decision === 'CANCEL') {
                    message = summary + decisionReason;
                } else {
                    message = summary + compare(suggestedPackBase) + ` ${decisionReason} Không tạo PR trùng.`;
                }

                const timelyNeed = inboundKnown ? Prisma.Decimal.max(0, gross.sub(inbound)) : null;
                const adjustment = (need: Prisma.Decimal | null) => {
                    if (decision === 'REVIEW' || !plannedKnown || need === null) return { direction: 'REVIEW' as const, deltaBase: null };
                    const delta = need.sub(planned);
                    return {
                        direction: (need.eq(0) && canCancelEntirePr && !hasAnyActivePo && !hasNonPendingPr)
                            ? 'CANCEL' as const
                            : delta.gt(0) ? 'INCREASE' as const : delta.lt(0) ? 'DECREASE' as const : 'KEEP' as const,
                        deltaBase: delta.toString()
                    };
                };

                const liveState = await computeLiveReconciliationStateVersion(tx, primaryRequest.id, itemType, itemId, new Date(capturedAt));

                return {
                    ...existing,
                    review: {
                        message: message + ' ' + assessment.notes,
                        grossDemandBase: suggestedBase,
                        baseUnit: unit,
                        reconciliation: {
                            plannedBase: plannedKnown ? planned.toString() : null,
                            plannedBasis: itemType === 'INGREDIENT' ? 'CURRENT_PACK_ESTIMATE' as const : 'INVENTORY_UNIT' as const,
                            inboundBase: inboundKnown ? inbound.toString() : null,
                            inboundEvidence: !orders.length ? 'NONE' as const : inboundConfirmed ? 'CONFIRMATION_PRESENT' as const : 'UNCONFIRMED' as const,
                            timelyNeedBase: timelyNeed?.toString() ?? null,
                            timely: adjustment(timelyNeed),
                            late: adjustment(gross),
                            ...(!orders.length && plannedKnown ? {
                                suggestedTotalBase: suggestedPackBase.toString(),
                                suggestedAdjustment: adjustment(suggestedPackBase)
                            } : {}),
                            decision,
                            purchaseRequestId: primaryRequest.id,
                            purchaseRequestNumber: primaryRequest.requestNumber,
                            purchaseRequestStatus: primaryRequest.status,
                            availableStock: assessment.available.toString(),
                            minThreshold: assessment.threshold.toString(),
                            recalculatedDemandBase: gross.toString(),
                            currentPrQuantityBase: rows.length > 1 ? null : plannedKnown ? planned.toString() : null,
                            recommendedQuantityBase,
                            canCancelEntirePr,
                            multiItemPr: multiCheck.multiItemPr,
                            decisionReason,
                            dataCompleteness: assessment.dataCompleteness,
                            evaluatedAt: capturedAt,
                            stateVersion: liveState.stateVersion
                        }
                    }
                };
            } catch (error) {
                if (!(error instanceof HttpError) || error.statusCode !== 409) throw error;
                const liveState = await computeLiveReconciliationStateVersion(tx, primaryRequest.id, itemType, itemId, new Date(capturedAt));
                return {
                    ...existing,
                    review: {
                        message: 'Đã có PR/PO đang xử lý; cần ADMIN xem xét lại. ' + error.message,
                        grossDemandBase: null,
                        baseUnit: null,
                        reconciliation: {
                            plannedBase: null,
                            plannedBasis: itemType === 'INGREDIENT' ? 'CURRENT_PACK_ESTIMATE' as const : 'INVENTORY_UNIT' as const,
                            inboundBase: null,
                            inboundEvidence: 'NONE' as const,
                            timelyNeedBase: null,
                            timely: { direction: 'REVIEW' as const, deltaBase: null },
                            late: { direction: 'REVIEW' as const, deltaBase: null },
                            decision: 'REVIEW' as const,
                            purchaseRequestId: primaryRequest.id,
                            purchaseRequestNumber: primaryRequest.requestNumber,
                            purchaseRequestStatus: primaryRequest.status,
                            availableStock: null,
                            minThreshold: null,
                            recalculatedDemandBase: null,
                            currentPrQuantityBase: null,
                            recommendedQuantityBase: null,
                            canCancelEntirePr: false,
                            multiItemPr: false,
                            decisionReason: 'Không đủ bằng chứng để tự động đối soát; cần ADMIN kiểm tra. ' + error.message,
                            dataCompleteness: 'INCOMPLETE' as const,
                            evaluatedAt: capturedAt,
                            stateVersion: liveState.stateVersion
                        }
                    }
                };
            }
        }
        try {
            const assessment = await assessItemReplenishment(tx, itemType, itemId, { allowIncompleteSupplier: true });
            const selected = assessment.selectedSupplier;
            if (!selected) return { ...base, decision: 'BLOCKED' as const, requests, plan: null,
                reason: assessment.status === 'NO_SHORTAGE' ? 'NO_SHORTAGE' :
                    assessment.reasonCode ?? 'DRAFT_SUPPLIER_MISSING' };
            const candidates = assessment.candidates.map(candidate => candidateTerms(itemType, itemId, candidate));
            const terms = candidateTerms(itemType, itemId, selected);
            return { ...base, decision: 'READY' as const, reason: null, requests, candidates,
                plan: { planHash: terms.planHash, supplierId: selected.supplierId, supplierName: selected.supplierName,
                    quantity: terms.quantity, unitPrice: terms.unitPrice,
                    quantityBasis: itemType === 'INGREDIENT' ? 'PURCHASE_PACK' as const : 'INVENTORY_UNIT' as const,
                    notes: terms.notes } };
        } catch (error) {
            if (!(error instanceof HttpError) || error.statusCode !== 409) throw error;
            return { ...base, decision: 'BLOCKED' as const,
                reason: error.code || 'PURCHASE_PLAN_UNVERIFIED', requests, plan: null };
        }
    }, { timeout: 10000 });
}

/** The Agent may request a PENDING PR for a verified item, but cannot supply
 * quantity, price, supplier, approver or status. Backend re-reads all of these
 * under the canonical stock/purchasing locks, and records the graph lineage.
 */
export async function verifyAutomaticDraft(tx: Prisma.TransactionClient, input: Input, authority: Authority = {}) {
        const system = input.actorId === 'SYSTEM_READ_ONLY';
        if (system !== Boolean(authority.system) || (system && !authority.scanSessionId))
            throw new HttpError(403, 'Không có quyền lập PR tự động.', 'FORBIDDEN');
        if (!system) {
            const initiator = await tx.user.findUnique({ where: { id: input.actorId },
                select: { role: true, isActive: true } });
            if (!initiator?.isActive || initiator.role !== 'ADMIN')
                throw new HttpError(403, 'Chỉ ADMIN được khởi chạy quét kho thủ công.', 'FORBIDDEN');
        }
        if (authority.system && !await lockInventoryAlertClaim(tx, input.itemType, input.itemId,
            authority.system.attempt, authority.system.event))
            return blocked('DRAFT_SOURCE_CHANGED', 'Đợt thiếu hàng đã thay đổi hoặc không còn hiệu lực.');
        if ((await tx.systemSetting.findUnique({ where: { key: 'ai.enabled' } }))?.value === 'false')
            return blocked('AI_DISABLED', 'AI Agent đang bị tắt.');
        const log = await tx.agentLog.findUnique({ where: { id: input.auditId } });
        const actions = input.itemType === 'PRODUCT' ? ['AGENT_LANGGRAPH_PRODUCT_READONLY'] : ['AGENT_LANGGRAPH_READONLY'];
        if (!log || !actions.includes(log.action) || log.reference_type !== 'AgentGraphReadOnly' ||
            log.createdBy !== (system ? null : input.actorId) || log.result !== 'SUCCESS' ||
            log.fallback_used) return blocked('GRAPH_EVIDENCE_UNVERIFIED', 'Nhật ký phân tích không thuộc phạm vi được phép.');
        if (authority.system) {
            const provenance = z.object({ executionPrincipal: z.literal('SYSTEM_READ_ONLY'),
                triggerType: z.string(), sourceId: z.string(), businessActorId: id.optional(),
                scanSessionId: z.string() }).safeParse(parseJson(log.input, 65536));
            if (!provenance.success || provenance.data.scanSessionId !== authority.scanSessionId ||
                (authority.system.event ? provenance.data.triggerType !== authority.system.event.triggerType ||
                    provenance.data.sourceId !== authority.system.event.sourceId ||
                    provenance.data.businessActorId !== authority.system.event.actorId :
                    provenance.data.triggerType !== 'SCHEDULED' || provenance.data.businessActorId !== undefined))
                return blocked('GRAPH_EVIDENCE_UNVERIFIED', 'Nguồn sự kiện không khớp nhật ký phân tích.');
        }
        const rawAudit = parseJson(log.output, 1048576);
        const graph = auditSchema.safeParse(rawAudit);
        if (!graph.success || graph.data.graphId !== log.reference_id ||
            sha([input.actorId, graph.data.requestId]) !== graph.data.graphId ||
            (authority.scanSessionId && graph.data.scanSessionId !== authority.scanSessionId))
            return blocked('GRAPH_EVIDENCE_UNVERIFIED', 'Không xác minh được liên kết phiên phân tích.');
        const audit = graph.data;
        const plan = audit.purchasePlan;
        if (plan.itemType !== input.itemType || plan.itemId !== input.itemId || plan.plan.planHash !== input.planHash ||
            Math.abs(Date.now() - Date.parse(plan.capturedAt)) > 300000)
            return blocked('DRAFT_SOURCE_CHANGED', 'Kế hoạch nhập không khớp hoặc đã hết thời hạn.');
        const ingredient = input.itemType === 'INGREDIENT' ? audit.perception?.find(row => row.ingredientId === input.itemId) : undefined;
        const product = input.itemType === 'PRODUCT' ? audit.productEvidence?.find(row => row.productId === input.itemId) : undefined;
        if (!ingredient && !product) return blocked('GRAPH_SCOPE_INVALID', 'Mặt hàng không nằm trong kết quả phân tích đã lưu.');
        if (ingredient) await lockAutomaticIngredientSource(tx, input.itemId);
        else await lockProductPurchaseSource(tx, product!.inventoryId);
        if (Date.now() - log.triggered_at.getTime() > 300000 || log.triggered_at.getTime() > Date.now() + 1000)
            return blocked('GRAPH_EVIDENCE_STALE', 'Phiên phân tích đã cũ. Cần quét tồn kho lại.');
        const run = z.object({ actorId: id, requestId: z.uuid(), status: z.string(),
            trace: z.array(eventSchema) }).safeParse(await readGraphCheckpoint(tx, audit.graphId));
        if (!run.success || run.data.actorId !== input.actorId || run.data.requestId !== audit.requestId ||
            run.data.status !== audit.status)
            return blocked('GRAPH_CHECKPOINT_INVALID', 'Checkpoint không khớp nhật ký phân tích.');
        const trace = run.data.trace;
        const observationIndex = trace.findIndex(event => event.node === (ingredient ? 'inventory_observation' : 'product_analysis') &&
            event.status === 'INVENTORY_OBSERVATION_VERIFIED');
        const readTools = ingredient ? ['getIngredientAvailability', 'getIngredientBatches'] : ['getProductInventoryEvidence'];
        const selectionIndex = trace.findIndex(event => event.node === 'inventory_observation' &&
            event.status === 'LLM_READ_SELECTION_VERIFIED' && readTools.includes(event.tool ?? '') &&
            event.nativeSelection?.toolsExposed.includes(event.tool ?? ''));
        const planSelectionIndex = trace.findIndex(event => event.node === 'purchase_planning' &&
            event.status === 'LLM_READ_SELECTION_VERIFIED' && event.tool === 'getPurchaseDraftPlan' &&
            event.nativeSelection?.toolsExposed.includes('getPurchaseDraftPlan') &&
            isDeepStrictEqual(event.nativeSelection.validatedArguments, { itemType: input.itemType, itemId: input.itemId }));
        const planIndex = trace.findIndex(event => event.node === 'purchase_planning' &&
            event.status === 'PURCHASE_PLAN_VERIFIED' && event.tool === 'getPurchaseDraftPlan' &&
            isDeepStrictEqual(event.purchasePlan, (rawAudit as { purchasePlan?: unknown }).purchasePlan));
        if (selectionIndex < 0 || observationIndex <= selectionIndex ||
            !readTools.every(tool => trace.some((event, index) => index > selectionIndex && index < observationIndex &&
                event.node === 'tool_registry' && event.status === 'BACKEND_READ_VALIDATED' && event.tool === tool)) ||
            planSelectionIndex <= observationIndex || planIndex <= planSelectionIndex ||
            !trace.slice(planIndex + 1).some(event => event.node === 'audit' && event.status === 'CHECKPOINTED'))
            return blocked('GRAPH_ANALYSIS_INCOMPLETE', 'Chưa đủ bằng chứng đọc tồn kho và lập kế hoạch bằng Native Tool Calling.');
        const actionRun = z.object({ actorId: id, requestId: z.uuid(), inputHash: z.string(),
            status: z.literal('RUNNING'), trace: z.array(eventSchema) })
            .safeParse(await readGraphCheckpoint(tx, input.actionGraphId));
        const actionArgs = { auditId: input.auditId, itemType: input.itemType, itemId: input.itemId,
            planHash: input.planHash, actionGraphId: input.actionGraphId };
        if (!actionRun.success || actionRun.data.actorId !== input.actorId ||
            sha([input.actorId, actionRun.data.requestId]) !== input.actionGraphId ||
            actionRun.data.inputHash !== sha([input.actorId, audit.graphId,
                [actionArgs.itemType, actionArgs.itemId, actionArgs.auditId, actionArgs.planHash, actionArgs.actionGraphId]]) ||
            !actionRun.data.trace.some(event => event.node === 'pending_draft_selection' &&
                event.status === 'LLM_ACTION_SELECTION_VERIFIED' && event.tool === 'createDraftPurchaseRequest' &&
                isDeepStrictEqual(event.nativeSelection?.toolsExposed, ['createDraftPurchaseRequest']) &&
                isDeepStrictEqual(event.nativeSelection?.validatedArguments, actionArgs)) ||
            !actionRun.data.trace.some(event => event.node === 'pending_draft_registry' && event.status === 'ACTION_DISPATCH_STARTED'))
            return blocked('DRAFT_ACTION_UNVERIFIED', 'Chưa có bằng chứng LLM lựa chọn công cụ tạo yêu cầu nhập.');
        return {
            itemType: input.itemType,
            itemId: input.itemId,
            auditId: log.id,
            graphId: audit.graphId,
            actionGraphId: input.actionGraphId,
            scanSessionId: audit.scanSessionId ?? authority.scanSessionId ?? null
        };
}

// Compatibility for older Agent clients. All new PRs use the same locked assessment and writer.
export async function createAutomaticPurchaseDraft(input: Input, authority: Authority = {}) {
    const { itemType, itemId } = input;
    const outcome = await createUnifiedPurchaseRequests({
        actorId: authority.system ? null : input.actorId, items: [{ itemType, itemId }],
        scanSessionId: authority.scanSessionId, demandSourceKey: 'audit:' + sha(input.auditId),
        requireVerifiedOrigin: true,
        verify: async tx => [await verifyAutomaticDraft(tx, input, authority)],
        expectedPlans: [input]
    });
    const pr = outcome.created[0];
    const line = pr?.items[0];
    if (!pr || !line) return blocked('DRAFT_SOURCE_CHANGED', 'Nhu cầu đã thay đổi.');
    return { status: pr.replayed ? 'EXISTS' as const : 'CREATED' as const, purchaseRequestId: pr.purchaseRequestId,
        requestNumber: pr.requestNumber, requestStatus: pr.status, supplierId: pr.supplierId,
        supplierName: pr.supplierName, quantity: line.quantity, unitPrice: line.unitPrice,
        message: 'Đã đối soát yêu cầu nhập hàng.' };
}

export const preliminaryFallbackReasonSchema = z.enum([
    'NO_CONSUMPTION_HISTORY',
    'MISSING_SUPPLY_EVIDENCE',
    'NO_ELIGIBLE_SUPPLIER',
    'SUPPLIER_TERMS_INCOMPLETE'
]);
export const preliminaryPurchaseRequestSchema = z.strictObject({
    actorId: id,
    auditId: id,
    itemType: z.enum(['PRODUCT', 'INGREDIENT']),
    itemId: id,
    fallbackReason: preliminaryFallbackReasonSchema,
    fallbackDetail: z.string().trim().min(1).max(1000).optional(),
    scanSessionId: id.optional()
});
export type PreliminaryPurchaseRequestInput = z.infer<typeof preliminaryPurchaseRequestSchema>;

const preliminaryAuditSchema = z.object({
    graphId: z.string().regex(/^[a-f0-9]{64}$/),
    requestId: z.uuid(),
    scanSessionId: z.string(),
    status: z.literal('SUCCEEDED'),
    checkpointDurable: z.literal(true),
    readOnly: z.literal(true),
    inventoryObservationOnly: z.literal(true),
    approvalOrPurchaseAttempted: z.literal(false),
    productEvidence: z.array(z.object({
        productId: id, inventoryId: id, physical: z.number().int(),
        reserved: z.number().int(), usable: z.number().int(), minThreshold: z.number().int(), unit: z.string()
    })).min(1).optional(),
    perception: auditSchema.shape.perception
});

/**
 * Compatibility adapter for packaged products whose usable stock <= minThreshold
 * when real consumption history is absent (demand.rate = 0) or supplier supply evidence
 * is incomplete. Creates a PENDING PR marked via `supplierHoldReason` so ADMIN
 * must verify supplier/supply confirmation/shelf-life before approving into a PO.
 */
export async function createPreliminaryPurchaseRequest(
    input: PreliminaryPurchaseRequestInput,
    authority: Authority = {}
) {
    const { itemType, itemId } = input;
    const verify = async (tx: Prisma.TransactionClient) => {
        const system = input.actorId === 'SYSTEM_READ_ONLY';
        if (system !== Boolean(authority.system) || (system && !authority.scanSessionId))
            throw new HttpError(403, 'Không có quyền lập PR sơ bộ tự động.', 'FORBIDDEN');
        if (!system) {
            const initiator = await tx.user.findUnique({ where: { id: input.actorId },
                select: { role: true, isActive: true } });
            if (!initiator?.isActive || initiator.role !== 'ADMIN')
                throw new HttpError(403, 'Chỉ ADMIN được khởi chạy lập PR sơ bộ.', 'FORBIDDEN');
        }
        if (authority.system && !await lockInventoryAlertClaim(tx, itemType, input.itemId,
            authority.system.attempt, authority.system.event))
            return blocked('DRAFT_SOURCE_CHANGED', 'Đợt thiếu hàng đã thay đổi hoặc không còn hiệu lực.');
        if ((await tx.systemSetting.findUnique({ where: { key: 'ai.enabled' } }))?.value === 'false')
            return blocked('AI_DISABLED', 'AI Agent đang bị tắt.');

        const log = await tx.agentLog.findUnique({ where: { id: input.auditId } });
        if (!log || log.action !== (itemType === 'PRODUCT' ? 'AGENT_LANGGRAPH_PRODUCT_READONLY' : 'AGENT_LANGGRAPH_READONLY') ||
            log.reference_type !== 'AgentGraphReadOnly' ||
            log.createdBy !== (system ? null : input.actorId) ||
            log.result !== 'SUCCESS' || log.fallback_used)
            return blocked('GRAPH_EVIDENCE_UNVERIFIED', 'Nhật ký phân tích không thuộc phạm vi PR sơ bộ được phép.');
        if (authority.system) {
            const provenance = z.object({
                executionPrincipal: z.literal('SYSTEM_READ_ONLY'),
                triggerType: z.string(), sourceId: z.string(),
                businessActorId: id.optional(), scanSessionId: z.string()
            }).safeParse(parseJson(log.input, 65536));
            if (!provenance.success || provenance.data.scanSessionId !== authority.scanSessionId ||
                (authority.system.event ? provenance.data.triggerType !== authority.system.event.triggerType ||
                    provenance.data.sourceId !== authority.system.event.sourceId ||
                    provenance.data.businessActorId !== authority.system.event.actorId :
                    provenance.data.triggerType !== 'SCHEDULED' || provenance.data.businessActorId !== undefined))
                return blocked('GRAPH_EVIDENCE_UNVERIFIED', 'Nguồn sự kiện không khớp nhật ký phân tích.');
        }
        if (Date.now() - log.triggered_at.getTime() > 300000 || log.triggered_at.getTime() > Date.now() + 1000)
            return blocked('GRAPH_EVIDENCE_STALE', 'Phiên phân tích đã cũ. Cần quét tồn kho lại.');

        const rawAudit = parseJson(log.output, 1048576);
        const graph = preliminaryAuditSchema.safeParse(rawAudit);
        if (!graph.success || graph.data.graphId !== log.reference_id ||
            sha([input.actorId, graph.data.requestId]) !== graph.data.graphId ||
            (authority.scanSessionId && graph.data.scanSessionId !== authority.scanSessionId))
            return blocked('GRAPH_EVIDENCE_UNVERIFIED', 'Không xác minh được liên kết phiên phân tích.');
        const audit = graph.data;


        const run = z.object({ actorId: id, requestId: z.uuid(), status: z.string(),
            trace: z.array(eventSchema) }).safeParse(await readGraphCheckpoint(tx, audit.graphId));
        if (!run.success || run.data.actorId !== input.actorId || run.data.requestId !== audit.requestId ||
            run.data.status !== audit.status)
            return blocked('GRAPH_CHECKPOINT_INVALID', 'Checkpoint không khớp nhật ký phân tích.');
        const observed = run.data.trace.some(event =>
            event.node === (itemType === 'PRODUCT' ? 'product_analysis' : 'inventory_observation') &&
            event.status === 'INVENTORY_OBSERVATION_VERIFIED');
        if (!observed)
            return blocked('GRAPH_ANALYSIS_INCOMPLETE', 'Chưa đủ bằng chứng đọc tồn kho sản phẩm để lập PR sơ bộ.');

        const held = run.data.trace.some(event => event.node === 'purchase_planning' &&
            event.status === 'PURCHASE_PLAN_VERIFIED' && z.object({ itemId: z.literal(itemId),
                itemType: z.literal(itemType), decision: z.literal('BLOCKED'),
                reason: z.enum(['DRAFT_SUPPLIER_MISSING','DRAFT_SUPPLIER_TERMS_INVALID','DRAFT_DEMAND_HISTORY_UNVERIFIED'])
            }).safeParse(event.purchasePlan).success);
        if (!held) return blocked('GRAPH_ANALYSIS_INCOMPLETE', 'Thiếu bằng chứng cần ADMIN xác minh.');
        if (itemType === 'INGREDIENT') {
            const snapshot = audit.perception?.find(row => row.ingredientId === itemId);
            await lockAutomaticIngredientSource(tx, itemId);
            const current = await tx.ingredient.findUnique({ where: { id: itemId }, select: { rowVersion: true } });
            if (!snapshot || current?.rowVersion !== snapshot.rowVersion)
                return blocked('DRAFT_SOURCE_CHANGED', 'Nguyên liệu đã thay đổi.');
            return [{
                itemType,
                itemId,
                auditId: log.id,
                graphId: audit.graphId,
                actionGraphId: null,
                scanSessionId: audit.scanSessionId ?? authority.scanSessionId ?? input.scanSessionId ?? null
            }];
        }
        const evidence = audit.productEvidence?.find(row => row.productId === input.itemId);
        if (!evidence) return blocked('GRAPH_SCOPE_INVALID', 'Không có bằng chứng sản phẩm.');
        await lockProductPurchaseSource(tx, evidence.inventoryId);
        const inv = await tx.inventory.findUnique({ where: { productId: input.itemId },
            include: { product: true, batches: true } });
        if (!inv || inv.id !== evidence.inventoryId || inv.productId !== input.itemId ||
            inv.product.requiresRecipe || !inv.product.isActive || inv.product.deletedAt || inv.product.pendingDeleteUntil)
            return blocked('DRAFT_PRODUCT_INVALID', 'Sản phẩm đóng gói không còn hợp lệ.');
        const balance = packagedStockBalance(inv);
        const usable = balance.available;
        if (!balance.valid || evidence.physical !== inv.quantity || evidence.reserved !== inv.reservedStock ||
            evidence.usable !== usable || evidence.minThreshold !== inv.minThreshold || evidence.unit !== inv.unit)
            return blocked('DRAFT_SOURCE_CHANGED', 'Tồn kho hoặc các lô sản phẩm đã thay đổi/chưa khớp.');
        if (inv.minThreshold <= 0 || usable > inv.minThreshold)
            return blocked('NO_SHORTAGE', 'Sản phẩm chưa tới ngưỡng nhập hàng hoặc chưa thiết lập ngưỡng.');
        return [{
            itemType,
            itemId,
            auditId: log.id,
            graphId: audit.graphId,
            actionGraphId: null,
            scanSessionId: audit.scanSessionId ?? authority.scanSessionId ?? input.scanSessionId ?? null
        }];
    };
    const result = await createUnifiedPurchaseRequests({
        actorId: authority.system ? null : input.actorId, items: [{ itemType, itemId }], verify,
        requireVerifiedOrigin: true,
        scanSessionId: input.scanSessionId, demandSourceKey: 'audit:' + sha(input.auditId),
        requireMissingSupplier: true
    });
    const request = result.created[0];
    const line = request?.items[0];
    if (!request || !line) return blocked('DRAFT_SOURCE_CHANGED', 'Nhu cầu nhập đã thay đổi.');
    return { status: request.replayed ? 'EXISTS' as const : 'CREATED' as const,
        prMode: 'PRELIMINARY' as const, prType: 'PR_CREATED_PRELIMINARY' as const,
        purchaseRequestId: request.purchaseRequestId, requestNumber: request.requestNumber,
        requestStatus: request.status, supplierId: request.supplierId, supplierName: request.supplierName,
        supplierHoldReason: request.supplierHoldReason, quantity: line.quantity, unitPrice: line.unitPrice,
        fallbackReason: input.fallbackReason, message: 'PR chờ ADMIN xác minh nhà cung cấp và giá.' };
}
