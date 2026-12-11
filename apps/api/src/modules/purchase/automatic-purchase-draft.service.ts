import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { Prisma, prisma, completedBusinessDayWindow, readVerifiedDemandLedger, consumedLedgerQuantity, DemandHistoryError,
    lockInventoryAlertClaim, packagedStockBalance, type InventoryBusinessEvent } from '@cafe-project/database';
import { z } from 'zod';
import { HttpError } from '../../common/http-error';
import { lockAutomaticIngredientSource, verifyAndLockAutomaticNeed,
    lockProductPurchaseSource, ensureNoProductPurchaseInProgress } from './purchase-need.guard';
import { persistPendingPurchaseRequest } from './purchase.repository';
import { getUnitConversionFactor, isKnownUnit } from '../../common/unit-conversion';
import { getReorderPlanningSettings } from '../system-setting/system-setting.service';
import { currentSupplyEvidence } from '../supplier/supplier-supply-evidence.service';
import { procurementMilpInput, solveProcurementMilp, type ProcurementMilpInput } from '@cafe-project/database';
import { computeSnapshotDigest, computeCommitRequestHash } from './snapshot-digest';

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
const checkAmount = (quantity: number, price: Prisma.Decimal) => {
    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 2147483647 ||
        price.lte(0) || price.mul(quantity).gte('10000000000'))
        blocked('DRAFT_AMOUNT_INVALID', 'Số lượng hoặc giá trị nhập hàng vượt giới hạn hợp lệ.');
};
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

type DraftTerms = { supplierId: string; quantity: number; unitPrice: Prisma.Decimal;
            ingredientId?: string; productId?: string; inventoryId?: string; notes: string;
            grossDemandBase: Prisma.Decimal; baseUnit: string; conversion: Prisma.Decimal };
const draftTermsHash = (itemType: Input['itemType'], itemId: string, terms: DraftTerms) =>
    sha([itemType, itemId, terms.supplierId, terms.quantity, terms.unitPrice.toFixed(2), terms.notes]);
const validPack = (purchaseUnit: string, baseUnit: string, amount: Prisma.Decimal, packaged: boolean) => {
    if (!purchaseUnit.trim() || !amount.isFinite() || amount.lte(0) ||
        (packaged || baseUnit === 'piece') && !amount.isInteger()) return false;
    try {
        return purchaseUnit === baseUnit || isKnownUnit(purchaseUnit) && (!packaged || isKnownUnit(baseUnit))
            ? getUnitConversionFactor(purchaseUnit, baseUnit).eq(amount) : true;
    } catch { return false; }
};

// Reuse the verified physical consumption ledger and Vietnam business-day
// windows. These are descriptive averages, not backtested model accuracy.
async function calculateDemand(tx: Prisma.TransactionClient, itemType: Input['itemType'], itemId: string,
    available: Prisma.Decimal, threshold: Prisma.Decimal, leadTimeDays: number) {
    if (!Number.isSafeInteger(leadTimeDays) || leadTimeDays < 0 || leadTimeDays > 365)
        return blocked('DRAFT_SUPPLIER_TERMS_INVALID', 'Thời gian giao hàng không hợp lệ.');
    const asOf = new Date();
    const window = completedBusinessDayWindow(asOf, 30);
    const rows = await readVerifiedDemandLedger(tx, itemType, itemId, window.windowStart, window.windowEnd)
        .catch(error => {
            if (error instanceof DemandHistoryError)
                return blocked('DRAFT_DEMAND_HISTORY_UNVERIFIED', 'Lịch sử tiêu hao chưa đủ bằng chứng.');
            throw error;
        });
    const rates = [7, 14, 30].map(days => {
        const start = completedBusinessDayWindow(asOf, days).windowStart;
        return consumedLedgerQuantity(rows.filter(row => row.createdAt >= start && row.committedAt < window.windowEnd))
            .div(days).toDecimalPlaces(6);
    });
    const settings = await getReorderPlanningSettings(tx);
    // Conservative simple planning: highest observed calendar-day average
    // across the three agreed windows. Unknown days are NOT verified zero demand.
    const rate = Prisma.Decimal.max(...rates);
    const horizon = settings.days + leadTimeDays;
    const forecast = rate.mul(horizon).toDecimalPlaces(3, Prisma.Decimal.ROUND_CEIL);
    const gross = Prisma.Decimal.max(0, threshold.add(forecast).sub(available));
    return { gross, rate, horizon, notes: `Tiêu hao bình quân quan sát 7/14/30 ngày: ${rates.map(v => v.toString()).join(' / ')} mỗi ngày. Dùng mức cao nhất để ước tính ${horizon} ngày (chu kỳ nhập ${settings.days}, giao hàng ${leadTimeDays}), nhu cầu ${forecast}; tồn khả dụng ${available}, ngưỡng ${threshold}, lượng cần bổ sung ${gross}. ${rows.length ? 'Ước tính từ lịch sử đã ghi nhận, ngày không có giao dịch chưa chứng minh nhu cầu bằng 0.' : 'Chưa ghi nhận lịch sử tiêu hao; chỉ có thể tính thiếu hụt tồn kho, chưa có dự báo đáng tin cậy.'}` };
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

async function resolveDraftTerms(tx: Prisma.TransactionClient, itemType: Input['itemType'], itemId: string,
    ingredient?: NonNullable<z.infer<typeof auditSchema>['perception']>[number],
    product?: NonNullable<z.infer<typeof auditSchema>['productEvidence']>[number], reviewOnly = false,
    supplierId?: string, planningOnly = false): Promise<DraftTerms> {
    let terms: DraftTerms;
    if (itemType === 'INGREDIENT') {
            const need = await verifyAndLockAutomaticNeed(tx, itemId, { includeThreshold: true, reviewOnly });
            if (ingredient && (need.rowVersion !== ingredient.rowVersion || need.movementCursor !== ingredient.movementCursor ||
                !new Prisma.Decimal(need.available).eq(ingredient.availableQuantity) ||
                !new Prisma.Decimal(need.threshold).eq(ingredient.thresholdQuantity)))
                return blocked('DRAFT_SOURCE_CHANGED', 'Tồn kho đã thay đổi. Cần phân tích lại.');
            const row = await tx.ingredient.findUniqueOrThrow({ where: { id: itemId } });
            const links = await tx.supplierIngredient.findMany({ where: { ingredientId: row.id, ...(supplierId ? { supplierId } : {}),
                supplier: { status: 'ACTIVE', deletedAt: null } },
                orderBy: [{ isPreferred: 'desc' }, { pricePerBaseUnit: 'asc' }, { leadTimeDays: 'asc' }, { id: 'asc' }] });
            const link = links.find(l => l.conversionTargetUnit === row.baseUnit &&
                validPack(l.purchaseUnit, row.baseUnit, l.conversionQuantity, false) &&
                l.pricePerBaseUnit.gt(0) && l.minOrderQuantity > 0);
            if (!link) return blocked(links.length ? 'DRAFT_SUPPLIER_TERMS_INVALID' : 'DRAFT_SUPPLIER_MISSING',
                links.length ? 'Nhà cung cấp nguyên liệu chưa có giá, MOQ hoặc quy cách hợp lệ.' : 'Chưa có nhà cung cấp nguyên liệu đang hoạt động.');
            const demand = await calculateDemand(tx, itemType, itemId, new Prisma.Decimal(need.available),
                new Prisma.Decimal(need.threshold), link.leadTimeDays);
            if (!reviewOnly && demand.gross.lte(0)) return blocked('NO_SHORTAGE', 'Chưa xác định được lượng cần bổ sung tại ngưỡng.');
            const quantity = demand.gross.gt(0) ? Math.max(link.minOrderQuantity, demand.gross.div(link.conversionQuantity).ceil().toNumber()) : 0;
            const unitPrice = link.pricePerBaseUnit.mul(link.conversionQuantity).toDecimalPlaces(2);
            terms = { supplierId: link.supplierId, ingredientId: row.id, quantity, unitPrice,
                grossDemandBase: demand.gross, baseUnit: row.baseUnit, conversion: link.conversionQuantity,
                notes: demand.notes + ` Đề xuất ${quantity} ${link.purchaseUnit} = ${link.conversionQuantity.mul(quantity)} ${row.baseUnit} theo quy cách/MOQ đã lưu.` +
                    await supplierReview(tx, itemType, itemId, link, quantity, link.conversionQuantity.mul(quantity), demand.rate, reviewOnly || planningOnly) };
    } else {
            const evidence = product;
            const inv = await tx.inventory.findUnique({ where: { productId: itemId },
                include: { product: true, batches: true } });
            if (!inv || inv.productId !== itemId || inv.product.requiresRecipe ||
                !inv.product.isActive || inv.product.deletedAt || inv.product.pendingDeleteUntil)
                return blocked('DRAFT_PRODUCT_INVALID', 'Sản phẩm đóng gói không còn hợp lệ.');
            const balance = packagedStockBalance(inv);
            const usable = balance.available;
            if (!balance.valid ||
                evidence && (evidence.inventoryId !== inv.id || evidence.physical !== inv.quantity || evidence.reserved !== inv.reservedStock ||
                evidence.usable !== usable || evidence.minThreshold !== inv.minThreshold || evidence.unit !== inv.unit))
                return blocked('DRAFT_SOURCE_CHANGED', 'Tồn kho hoặc các lô sản phẩm đã thay đổi/chưa khớp.');
            if (!reviewOnly && (inv.minThreshold <= 0 || usable > inv.minThreshold))
                return blocked('NO_SHORTAGE', 'Sản phẩm chưa tới ngưỡng nhập hàng hoặc chưa thiết lập ngưỡng.');
            if (!reviewOnly) await ensureNoProductPurchaseInProgress(tx, inv.id, inv.productId);
            const links = await tx.supplierProduct.findMany({ where: { productId: inv.productId, ...(supplierId ? { supplierId } : {}),
                supplier: { status: 'ACTIVE', deletedAt: null } },
                orderBy: [{ isPreferred: 'desc' }, { price: 'asc' }, { leadTimeDays: 'asc' }, { id: 'asc' }] });
            const link = links.find(l => l.purchaseUnit && l.conversionTargetUnit === inv.unit &&
                Number.isSafeInteger(l.conversionQuantity) &&
                validPack(l.purchaseUnit, inv.unit, new Prisma.Decimal(l.conversionQuantity!), true) &&
                l.price.gt(0) && l.minOrderQuantity > 0);
            if (!link) return blocked(links.length ? 'DRAFT_SUPPLIER_TERMS_INVALID' : 'DRAFT_SUPPLIER_MISSING',
                links.length ? 'Nhà cung cấp sản phẩm chưa có giá, MOQ hoặc quy cách khớp đơn vị kho.' : 'Chưa có nhà cung cấp sản phẩm đang hoạt động.');
            // Existing product PR/MOQ/price are in inventory units, not packs.
            const pack = link.conversionQuantity!;
            const demand = await calculateDemand(tx, itemType, itemId, new Prisma.Decimal(usable),
                new Prisma.Decimal(inv.minThreshold), link.leadTimeDays);
            if (!reviewOnly && demand.gross.lte(0)) return blocked('NO_SHORTAGE', 'Chưa xác định được lượng cần bổ sung tại ngưỡng.');
            const quantity = demand.gross.gt(0) ? Math.ceil(Math.max(demand.gross.toNumber(), link.minOrderQuantity) / pack) * pack : 0;
            terms = { supplierId: link.supplierId, productId: inv.productId, inventoryId: inv.id,
                quantity, unitPrice: link.price, grossDemandBase: demand.gross, baseUnit: inv.unit, conversion: new Prisma.Decimal(pack),
                notes: demand.notes + ` Đề xuất ${quantity / pack} ${link.purchaseUnit} = ${quantity} ${inv.unit} theo quy cách/MOQ đã lưu.` +
                    await supplierReview(tx, itemType, itemId, link, quantity / pack, new Prisma.Decimal(quantity), demand.rate, reviewOnly || planningOnly) };
    }
    if (terms.quantity > 0 || !reviewOnly) checkAmount(terms.quantity, terms.unitPrice);
    return terms;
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
            try {
                const terms = await resolveDraftTerms(tx, itemType, itemId, undefined, undefined, true);
                const gross = terms.grossDemandBase;
                const orders = rows.flatMap(row => row.purchaseOrderItems).filter(line =>
                    !['REJECTED', 'CANCELLED', 'COMPLETED'].includes(line.purchaseOrder.status) && line.quantityOrdered > line.quantityReceived);
                const unit = terms.baseUnit;
                const suggestedBase = gross.toString();
                const suggestedPackBase = itemType === 'INGREDIENT' ? terms.conversion.mul(terms.quantity) : new Prisma.Decimal(terms.quantity);
                const summary = `Nhu cầu nhập tính lại: ${suggestedBase} ${unit}. `;
                // PR without an active PO is a planned commitment, not inbound stock.
                // Product PR quantities are inventory units; ingredient PRs are packs.
                // Legacy PRs have no immutable pack conversion, so label estimates.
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
                const compare = (target: Prisma.Decimal) => {
                    if (!plannedKnown) return 'Chưa đủ thông tin quy đổi của PR đang mở; ADMIN cần đối chiếu trước khi điều chỉnh.';
                    const delta = target.sub(planned);
                    return `PR chưa có PO còn ${planned} ${unit}${itemType === 'INGREDIENT' ? ' (ước tính theo quy cách hiện tại, cần xác nhận)' : ''}. ` +
                        (delta.gt(0) ? `Đề xuất tăng nhu cầu thêm ${delta} ${unit}.` : delta.lt(0) ?
                            `Đề xuất giảm nhu cầu ${delta.abs()} ${unit}.` : 'Đề xuất giữ nguyên nhu cầu đang mở.');
                };
                let message: string;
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
                        // Only an explicit matching delivery confirmation can
                        // justify subtracting inbound; a generic lead time is not ETA.
                        const quote = await tx.supplierSupplyEvidence.findFirst({ where: {
                            itemType, itemId, supplierId: po.supplierId, kind: 'CONFIRMATION',
                            evidenceReference: po.confirmationReference, recordedAt: { lte: po.confirmedAt },
                            validUntil: { gte: po.confirmedAt }
                        }, orderBy: { recordedAt: 'desc' } });
                        if (!quote?.deliveryAt || quote.deliveryAt <= new Date(capturedAt) ||
                            quote.minimumShelfLifeDays === null || quote.availablePacks === null ||
                            itemType === 'INGREDIENT' && quote.availablePacks < line.quantityOrdered)
                            verified = false;
                        // Delivery timing and shelf life must cover this order's
                        // actual demand horizon, not today's catalog estimates.
                        // In absence of explicit per-order timing/expiry evidence,
                        // leave the recommendation conditional for ADMIN.
                    }
                    const remaining = Prisma.Decimal.max(0, gross.sub(inbound));
                    inboundConfirmed = verified && inboundKnown;
                    message = !inboundKnown ? summary + 'Chưa đủ dữ liệu quy đổi PO để xác định lượng đang về; ADMIN cần đối chiếu trước khi quyết định. ' +
                        `Nếu PO không về kịp: ${compare(gross)} Không tự thay đổi PR/PO đã duyệt.` :
                        summary + `Đơn đã đặt còn ${inbound} ${unit} theo lượng chưa nhận và quy đổi PO. ` +
                        (verified ? `Nếu hàng về kịp nhu cầu và đủ HSD, đề xuất bổ sung ${remaining} ${unit}.` :
                            `Chưa đủ bằng chứng hàng về kịp và đủ HSD. Nếu toàn bộ ${inbound} ${unit} đáp ứng điều kiện, lượng bổ sung dự kiến ${remaining} ${unit}; ADMIN cần đối chiếu trước.`) +
                        ` Nếu PO về đúng kế hoạch: ${compare(remaining)} Nếu PO không về kịp: ${compare(gross)} Không tự thay đổi PR/PO đã duyệt.`;
                } else if (requests.some(request => request.status !== 'PENDING')) {
                    message = summary + compare(suggestedPackBase) + ` PR đã duyệt hoặc gửi; đề nghị ADMIN xem xét lại nhu cầu ${suggestedPackBase} ${unit} theo quy cách mua hiện tại. Không tự thay đổi PR đã duyệt.`;
                } else {
                    message = summary + compare(suggestedPackBase) + ` Đề xuất ADMIN cập nhật tổng lượng PR đang chờ duyệt thành ${suggestedPackBase} ${unit} theo quy cách mua hiện tại. Không tạo PR trùng.`;
                }
                const timelyNeed = inboundKnown ? Prisma.Decimal.max(0, gross.sub(inbound)) : null;
                const adjustment = (need: Prisma.Decimal | null) => {
                    if (!plannedKnown || need === null) return { direction: 'REVIEW' as const, deltaBase: null };
                    const delta = need.sub(planned);
                    return { direction: delta.gt(0) ? 'INCREASE' as const : delta.lt(0) ? 'DECREASE' as const : 'KEEP' as const,
                        deltaBase: delta.toString() };
                };
                return { ...existing, review: { message: message + ' ' + terms.notes, grossDemandBase: suggestedBase, baseUnit: unit,
                    reconciliation: { plannedBase: plannedKnown ? planned.toString() : null,
                        plannedBasis: itemType === 'INGREDIENT' ? 'CURRENT_PACK_ESTIMATE' as const : 'INVENTORY_UNIT' as const,
                        inboundBase: inboundKnown ? inbound.toString() : null,
                        inboundEvidence: !orders.length ? 'NONE' as const : inboundConfirmed ? 'CONFIRMATION_PRESENT' as const : 'UNCONFIRMED' as const,
                        timelyNeedBase: timelyNeed?.toString() ?? null, timely: adjustment(timelyNeed), late: adjustment(gross),
                        ...(!orders.length && plannedKnown ? { suggestedTotalBase: suggestedPackBase.toString(),
                            suggestedAdjustment: adjustment(suggestedPackBase) } : {}) } } };
            } catch (error) {
                if (!(error instanceof HttpError) || error.statusCode !== 409) throw error;
                return { ...existing, review: { message: 'Đã có PR/PO đang xử lý; cần ADMIN xem xét lại. ' + error.message,
                    grossDemandBase: null, baseUnit: null } };
            }
        }
        try {
            const mappings = itemType === 'INGREDIENT'
                ? await tx.supplierIngredient.findMany({ where: { ingredientId: itemId, supplier: { status: 'ACTIVE', deletedAt: null } }, orderBy: [{ isPreferred: 'desc' }, { pricePerBaseUnit: 'asc' }, { leadTimeDays: 'asc' }, { id: 'asc' }], select: { supplierId: true } })
                : await tx.supplierProduct.findMany({ where: { productId: itemId, supplier: { status: 'ACTIVE', deletedAt: null } }, orderBy: [{ isPreferred: 'desc' }, { price: 'asc' }, { leadTimeDays: 'asc' }, { id: 'asc' }], select: { supplierId: true } });
            const candidates: DraftTerms[] = [];
            let failure: HttpError | undefined;
            for (const mapping of mappings) {
                try { candidates.push(await resolveDraftTerms(tx, itemType, itemId, undefined, undefined, false, mapping.supplierId, true)); }
                catch (error) { if (!(error instanceof HttpError) || error.statusCode !== 409) throw error; failure ??= error; }
            }
            if (!candidates.length && failure) throw failure;
            const terms = candidates[0] ?? await resolveDraftTerms(tx, itemType, itemId);
            const supplier = await tx.supplier.findUniqueOrThrow({ where: { id: terms.supplierId },
                select: { name: true } });
            return { ...base, decision: 'READY' as const, reason: null, requests,
                candidates: candidates.map(candidate => ({ supplierId: candidate.supplierId,
                    quantity: candidate.quantity, unitPrice: candidate.unitPrice.toFixed(2),
                    totalAmount: candidate.unitPrice.mul(candidate.quantity).toFixed(2),
                    planHash: draftTermsHash(itemType, itemId, candidate), notes: candidate.notes })),
                plan: { planHash: draftTermsHash(itemType, itemId, terms),
                    supplierId: terms.supplierId, supplierName: supplier.name, quantity: terms.quantity,
                    unitPrice: terms.unitPrice.toFixed(2), quantityBasis: itemType === 'INGREDIENT' ? 'PURCHASE_PACK' as const : 'INVENTORY_UNIT' as const,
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
export async function createAutomaticPurchaseDraft(input: Input, authority: Authority = {}) {
    return await prisma.$transaction(async tx => {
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
        const source = 'agent-draft:' + sha([audit.graphId, input.itemType, input.itemId]);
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
        const existing = await tx.purchaseRequest.findUnique({ where: { demandSourceKey: source },
            include: { supplier: true, items: true } });
        if (existing) {
            const line = existing.items[0];
            if (existing.requestedBy !== null || !existing.aiGenerated || !existing.supplierId || !existing.supplier ||
                existing.items.length !== 1 || !line || (ingredient ? line.ingredientId !== input.itemId : line.productId !== input.itemId))
                return blocked('GRAPH_SCOPE_INVALID', 'Yêu cầu đã lưu không khớp mặt hàng.');
            return { status: 'EXISTS' as const, purchaseRequestId: existing.id, requestNumber: existing.requestNumber,
                requestStatus: existing.status, supplierId: existing.supplierId, supplierName: existing.supplier.name,
                quantity: line.quantity, unitPrice: line.unitPrice!.toFixed(2),
                message: 'Phiên phân tích này đã tạo yêu cầu; không tạo trùng.' };
        }
        const terms = await resolveDraftTerms(tx, input.itemType, input.itemId, ingredient, product, false, plan.plan.supplierId);
        if (draftTermsHash(input.itemType, input.itemId, terms) !== input.planHash ||
            terms.supplierId !== plan.plan.supplierId || terms.quantity !== plan.plan.quantity ||
            terms.unitPrice.toFixed(2) !== plan.plan.unitPrice)
            return blocked('DRAFT_SOURCE_CHANGED', 'Nhu cầu hoặc điều kiện cung cấp đã thay đổi. Cần quét lại.');
        const notes = terms.notes + ' Đây là PR chờ ADMIN duyệt, chưa phải đơn đặt hàng. Dự báo là ước tính từ lượng tiêu hao quan sát, không phải kết quả backtest.';
        const line = { ingredientId: terms.ingredientId, inventoryId: terms.inventoryId,
            quantity: terms.quantity, unitPrice: terms.unitPrice.toNumber(), notes };
        const request = await persistPendingPurchaseRequest(tx, {
            supplierId: terms.supplierId, demandSourceKey: source, aiGenerated: true, notes, items: [line]
        }, null, 'AI-' + randomUUID(), [{
            ...(terms.ingredientId ? { ingredient: { connect: { id: terms.ingredientId } } } : {
                inventory: { connect: { id: terms.inventoryId! } },
                product: { connect: { id: terms.productId! } }
            }),
            quantity: terms.quantity, unitPrice: terms.unitPrice, notes
        }]);
        await tx.agentLog.create({ data: {
            action: 'AGENT_PENDING_PR_CREATED', result: 'SUCCESS', fallback_used: false,
            createdBy: system ? null : input.actorId, reference_type: 'PurchaseRequest', reference_id: request.id,
            input: JSON.stringify({ graphId: audit.graphId, actionGraphId: input.actionGraphId, auditId: input.auditId,
                scanSessionId: audit.scanSessionId, itemType: input.itemType, itemId: input.itemId,
                executionPrincipal: input.actorId,
                ...(authority.system ? { alertAttempt: authority.system.attempt,
                    triggerType: authority.system.event?.triggerType ?? 'SCHEDULED',
                    sourceId: authority.system.event?.sourceId, businessActorId: authority.system.event?.actorId } : {}) }),
            output: JSON.stringify({ purchaseRequestId: request.id, status: 'PENDING', policy: 'VERIFIED_THRESHOLD_REVIEW_V1' }),
            reasoning: notes
        } });
        return { status: 'CREATED' as const, purchaseRequestId: request.id, requestNumber: request.requestNumber,
            requestStatus: request.status, supplierId: terms.supplierId, supplierName: request.supplier!.name,
            quantity: terms.quantity, unitPrice: terms.unitPrice.toFixed(2),
            message: 'Đã tạo yêu cầu nhập hàng chờ ADMIN duyệt.' };
    }, { timeout: 20000 });
}

type BatchSource = Pick<Input, 'auditId' | 'itemType' | 'itemId' | 'planHash'>;
const hash = z.string().regex(/^[a-f0-9]{64}$/);
export const procurementBatchSchema = z.strictObject({
    actorId: id, sources: z.array(automaticDraftSchema.omit({ actorId: true, actionGraphId: true })).min(1).max(100),
    attestations: z.array(z.string().max(2048)).max(100).optional()
});
export const procurementCommitSchema = procurementBatchSchema.extend({
    actionGraphId: hash,
    snapshotDigest: hash,
    solutionDigest: hash,
    scanSessionId: id.optional()
});
type BatchInput = z.infer<typeof procurementBatchSchema>;
type BatchAuthorities = Authority[];
type BatchLine = { itemType: Input['itemType']; itemId: string; inventoryId?: string;
    conversion: Prisma.Decimal; price: Prisma.Decimal; notes: string };
const keyFor = (source: BatchSource) => source.itemType + ':' + source.itemId;
async function verifyMilpRead(tx: Prisma.TransactionClient, actorId: string, source: BatchSource, authority: Authority) {
    const input = { ...source, actorId };
    const system = actorId === 'SYSTEM_READ_ONLY';
    if (system !== Boolean(authority.system) || system && !authority.scanSessionId)
        throw new HttpError(403, 'Không có quyền lập PR tự động.', 'FORBIDDEN');
    if (authority.system && !await lockInventoryAlertClaim(tx, input.itemType, input.itemId,
        authority.system.attempt, authority.system.event))
        return blocked('DRAFT_SOURCE_CHANGED', 'Đợt thiếu hàng đã thay đổi hoặc không còn hiệu lực.');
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
    return { ingredient, product, audit };
}
const scaled = (value: Prisma.Decimal, factor: number) => {
    const a = value.mul(factor);
    if (!a.isInteger() || a.lt(0) || a.gt('10000000000000'))
        return blocked('DRAFT_AMOUNT_INVALID', 'Giá hoặc quy cách vượt độ chính xác của mô hình.');
    return a.toNumber();
};
const money = (value: Prisma.Decimal | null) => value === null ? null : scaled(value, 100);
async function buildMilpSnapshot(tx: Prisma.TransactionClient, input: BatchInput, authorities: BatchAuthorities) {
    if (input.sources.length !== authorities.length || new Set(input.sources.map(keyFor)).size !== input.sources.length)
        return blocked('GRAPH_SCOPE_INVALID', 'Phạm vi tối ưu bị trùng hoặc thiếu bằng chứng.');
    if (input.actorId !== 'SYSTEM_READ_ONLY') {
        const actor = await tx.user.findUnique({ where: { id: input.actorId }, select: { role: true, isActive: true } });
        if (!actor?.isActive || actor.role !== 'ADMIN') throw new HttpError(403, 'FORBIDDEN');
    }
    if ((await tx.systemSetting.findUnique({ where: { key: 'ai.enabled' } }))?.value === 'false')
        return blocked('AI_DISABLED', 'AI Agent đang bị tắt.');
    const asOf = new Date();
    const problem: ProcurementMilpInput = { asOf: asOf.toISOString(), items: [], suppliers: [], offers: [] };
    const suppliers = new Map<string, ProcurementMilpInput['suppliers'][number]>();
    const revisions: unknown[] = [];
    const lines = new Map<string, BatchLine>();
    const sorted = input.sources.map((source, i) => ({ source, authority: authorities[i]! }))
        .sort((a, b) => keyFor(a.source).localeCompare(keyFor(b.source)));
    for (const { source, authority } of sorted) {
        const { ingredient, product, audit } = await verifyMilpRead(tx, input.actorId, source, authority);
        const itemId = keyFor(source);
        let available: Prisma.Decimal, threshold: Prisma.Decimal, baseUnit: string, inventoryId: string | undefined;
        let mappings: Array<{ id: string; supplierId: string; updatedAt: Date; purchaseUnit: string | null;
            conversionTargetUnit: string | null; conversion: Prisma.Decimal; minimumPacks: number;
            price: Prisma.Decimal; leadTimeDays: number; supplier: { updatedAt: Date; shippingFee: Prisma.Decimal | null;
                minimumOrderValue: Prisma.Decimal | null; freeShippingThreshold: Prisma.Decimal | null;
                neverFreeShipping: boolean; paymentTerms: string | null } }>;
        if (ingredient) {
            const need = await verifyAndLockAutomaticNeed(tx, source.itemId, { includeThreshold: true });
            if (need.rowVersion !== ingredient.rowVersion || need.movementCursor !== ingredient.movementCursor ||
                !new Prisma.Decimal(need.available).eq(ingredient.availableQuantity) ||
                !new Prisma.Decimal(need.threshold).eq(ingredient.thresholdQuantity))
                return blocked('DRAFT_SOURCE_CHANGED', 'Tồn kho đã thay đổi.');
            available = new Prisma.Decimal(need.available); threshold = new Prisma.Decimal(need.threshold);
            const row = await tx.ingredient.findUniqueOrThrow({
                where: { id: source.itemId },
                include: { batches: { orderBy: { id: 'asc' }, select: { id: true, quantityRemaining: true, qualityStatus: true, expirationDate: true } } }
            });
            const [openPrs, openPos] = await Promise.all([
                tx.purchaseRequestItem.findMany({
                    where: { ingredientId: source.itemId, request: { status: { in: ['PENDING', 'APPROVED', 'SENT'] } } },
                    select: { id: true, requestId: true, quantity: true, quantityReceived: true, request: { select: { status: true } } },
                    orderBy: { id: 'asc' }
                }),
                tx.purchaseOrderItem.findMany({
                    where: { ingredientId: source.itemId, purchaseOrder: { status: { notIn: ['CANCELLED', 'REJECTED', 'COMPLETED'] } } },
                    select: { id: true, purchaseOrderId: true, quantityOrdered: true, quantityReceived: true, conversionToBase: true, purchaseOrder: { select: { status: true } } },
                    orderBy: { id: 'asc' }
                })
            ]);
            revisions.push({
                itemId,
                rowVersion: need.rowVersion,
                movementCursor: need.movementCursor,
                physical: row.quantity.toString(),
                reserved: row.reserved.toString(),
                available: need.available,
                threshold: need.threshold,
                outboundInbound: need.outstandingInbound,
                batches: row.batches.map(b => ({ id: b.id, qty: b.quantityRemaining.toString(), status: b.qualityStatus, exp: b.expirationDate?.toISOString() ?? null })),
                openPrs: openPrs.map(p => ({ id: p.id, reqId: p.requestId, st: p.request.status, q: p.quantity, r: p.quantityReceived })),
                openPos: openPos.map(p => ({ id: p.id, poId: p.purchaseOrderId, st: p.purchaseOrder.status, q: p.quantityOrdered, r: p.quantityReceived, c: p.conversionToBase.toString() }))
            });
            baseUnit = row.baseUnit;
            mappings = (await tx.supplierIngredient.findMany({ where: { ingredientId: source.itemId,
                supplier: { status: 'ACTIVE', deletedAt: null } }, include: { supplier: true }, orderBy: { id: 'asc' } }))
                .map(m => ({ ...m, conversion: m.conversionQuantity, minimumPacks: m.minOrderQuantity,
                    price: m.pricePerBaseUnit.mul(m.conversionQuantity).toDecimalPlaces(2) }));
        } else {
            inventoryId = product!.inventoryId;
            await lockProductPurchaseSource(tx, inventoryId);
            const inv = await tx.inventory.findUniqueOrThrow({ where: { id: inventoryId },
                include: { product: true, batches: true } });
            const balance = packagedStockBalance(inv);
            if (inv.productId !== source.itemId || !inv.product.isActive || inv.product.requiresRecipe ||
                inv.product.deletedAt || inv.product.pendingDeleteUntil || !balance.valid || inv.minThreshold <= 0 ||
                balance.available > inv.minThreshold || product!.physical !== inv.quantity ||
                product!.reserved !== inv.reservedStock || product!.usable !== balance.available ||
                product!.minThreshold !== inv.minThreshold || product!.unit !== inv.unit)
                return blocked('DRAFT_SOURCE_CHANGED', 'Tồn kho sản phẩm đã thay đổi.');
            await ensureNoProductPurchaseInProgress(tx, inventoryId, source.itemId);
            available = new Prisma.Decimal(balance.available); threshold = new Prisma.Decimal(inv.minThreshold); baseUnit = inv.unit;
            revisions.push({
                itemId,
                physical: inv.quantity,
                reserved: inv.reservedStock,
                available: balance.available,
                threshold: inv.minThreshold,
                batches: inv.batches.map(b => ({ id: b.id, qty: b.quantity, exp: b.expirationDate.toISOString() }))
            });
            mappings = (await tx.supplierProduct.findMany({ where: { productId: source.itemId,
                supplier: { status: 'ACTIVE', deletedAt: null } }, include: { supplier: true }, orderBy: { id: 'asc' } }))
                .filter(m => m.conversionQuantity && m.conversionQuantity > 0)
                .map(m => ({ ...m, conversion: new Prisma.Decimal(m.conversionQuantity!),
                    minimumPacks: Math.ceil(m.minOrderQuantity / m.conversionQuantity!), price: m.price }));
        }
        const eligible = mappings.filter(m => m.purchaseUnit && m.conversionTargetUnit === baseUnit &&
            validPack(m.purchaseUnit, baseUnit, m.conversion, !!product) && m.price.gt(0) &&
            Number.isSafeInteger(m.minimumPacks) && m.minimumPacks > 0 &&
            Number.isSafeInteger(m.leadTimeDays) && m.leadTimeDays >= 0 && m.leadTimeDays <= 365);
        // Use a common conservative horizon, not a different demand for every supplier.
        const lead = Math.max(0, ...eligible.map(m => m.leadTimeDays));
        const demand = await calculateDemand(tx, source.itemType, source.itemId, available, threshold, lead);
        const min = scaled(demand.gross.toDecimalPlaces(3, Prisma.Decimal.ROUND_CEIL), 1000);
        const latestDeliveryAt = new Date(Date.parse(audit.purchasePlan.capturedAt) + Math.max(1, lead) * 86400000).toISOString();
        let max = min;
        let shelfCap: number | undefined;
        for (const m of eligible) {
            const terms = m.supplier;
            const ev = await currentSupplyEvidence(tx, { mappingId: m.id, itemType: source.itemType,
                itemId: source.itemId, supplierId: m.supplierId, mappingUpdatedAt: m.updatedAt }, asOf);
            const q = ev.confirmation;
            if (!q || !ev.policy?.minimumShelfLifeDays || !q.minimumShelfLifeDays ||
                q.minimumShelfLifeDays < ev.policy.minimumShelfLifeDays || !q.deliveryAt ||
                q.deliveryAt > latestDeliveryAt || !terms.paymentTerms?.trim() || terms.shippingFee === null ||
                terms.minimumOrderValue === null || terms.shippingFee.gt(0) && !terms.neverFreeShipping && terms.freeShippingThreshold === null)
                continue;
            const pack = scaled(m.conversion, 1000);
            const price = scaled(product ? m.price.mul(m.conversion) : m.price, 100);
            // No verified consumption means we cannot establish a safe spoilage bound.
            const cap = scaled(Prisma.Decimal.max(0, demand.rate.mul(q.minimumShelfLifeDays).sub(available))
                .toDecimalPlaces(3, Prisma.Decimal.ROUND_FLOOR), 1000);
            const usable = Math.min(1000000000, Math.floor(cap / pack));
            if (usable < m.minimumPacks || q.availablePacks < m.minimumPacks) continue;
            shelfCap = Math.min(shelfCap ?? cap, cap);
            max = Math.max(max, min + Math.max(pack - 1, m.minimumPacks * pack - min));
            suppliers.set(m.supplierId, { supplierId: m.supplierId, shippingFee: money(terms.shippingFee),
                minimumOrderValue: money(terms.minimumOrderValue),
                freeShipping: terms.neverFreeShipping ? 'NEVER' : money(terms.freeShippingThreshold),
                paymentTerms: terms.paymentTerms });
            problem.offers.push({ offerId: m.id, itemId, supplierId: m.supplierId, basePerPack: pack, pricePerPack: price,
                minimumPacks: m.minimumPacks, availablePacks: q.availablePacks, maximumUsablePacks: usable,
                quoteValidUntil: q.validUntil, deliveryAt: q.deliveryAt, shelfLifeDays: q.minimumShelfLifeDays });
            lines.set(m.id, { itemType: source.itemType, itemId: source.itemId, inventoryId,
                conversion: m.conversion, price: m.price, notes: demand.notes });
            revisions.push({
                mappingId: m.id,
                mappingUpdatedAt: m.updatedAt,
                supplierUpdatedAt: terms.updatedAt,
                leadTimeDays: m.leadTimeDays,
                minimumPacks: m.minimumPacks,
                purchaseUnit: m.purchaseUnit,
                conversion: m.conversion.toString(),
                price: m.price.toString(),
                policy: ev.policy,
                quote: q
            });
        }
        problem.items.push({ itemId, minimumBase: min, maximumBase: Math.max(min, Math.min(max, shelfCap ?? min)),
            latestDeliveryAt, minimumShelfLifeDays: 1 });
        // If the common safe limit falls below demand, the batch must be held.
        if (shelfCap !== undefined && shelfCap < min)
            return blocked('DRAFT_SHELF_LIFE_RISK', 'Không đủ giới hạn tiêu thụ trước hạn.');
        revisions.push([itemId, audit.graphId, available.toString(), threshold.toString(), demand.rate.toString(), demand.horizon]);
    }
    problem.suppliers = [...suppliers.values()].sort((a, b) => a.supplierId.localeCompare(b.supplierId));
    const parsed = procurementMilpInput.parse(problem);
    return { snapshot: { sourceRevision: computeSnapshotDigest(revisions), problem: parsed }, lines };
}
export async function readProcurementBatch(input: BatchInput, authorities: BatchAuthorities) {
    return prisma.$transaction(async tx => (await buildMilpSnapshot(tx, input, authorities)).snapshot,
        { isolationLevel: 'Serializable', timeout: 30000 });
}
export async function commitProcurementBatch(input: z.infer<typeof procurementCommitSchema>, authorities: BatchAuthorities) {
    // Solve outside the write transaction; the transaction must reproduce the exact source digest.
    const prepared = await readProcurementBatch(input, authorities);
    const preparedPlan = solveProcurementMilp(prepared.problem);
    if (preparedPlan.status !== 'OPTIMAL' || !preparedPlan.groups.length)
        return blocked('PROCUREMENT_NOT_OPTIMAL', preparedPlan.reason ?? 'Không có nhu cầu nhập.');
    const txStartedAt = Date.now();
    try {
    return await prisma.$transaction(async tx => {
        const { snapshot, lines } = await buildMilpSnapshot(tx, input, authorities);
        const { asOf, ...problem } = snapshot.problem;
        void asOf; // Match the Agent's clock-independent digest.
        const digest = computeSnapshotDigest({ revision: snapshot.sourceRevision, ...problem });
        const idempotencyKeyForGroup = (supplierId: string) =>
            input.scanSessionId ? `scan:${input.scanSessionId}:${supplierId}` : 'agent-milp:' + sha([input.actionGraphId, supplierId]);
        const replayedRequests: Array<{
            purchaseRequestId: string; requestNumber: string; requestStatus: string;
            supplierId: string; supplierName: string; lines: typeof preparedPlan.groups[number]['lines'];
        }> = [];
        let allReplayed = true;
        for (const group of preparedPlan.groups) {
            const key = idempotencyKeyForGroup(group.supplierId);
            await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))::text`;
            const itemsForHash = group.lines.map(line => {
                const info = lines.get(line.offerId)!;
                const quantity = info.itemType === 'INGREDIENT' ? line.packs : info.conversion.mul(line.packs).toNumber();
                return { itemId: info.itemId, qty: quantity, supplierId: group.supplierId, unitPrice: info.price.toFixed(2) };
            });
            const reqHash = computeCommitRequestHash(group.supplierId, itemsForHash);
            const receipt = await tx.agentPurchaseCommandReceipt.findUnique({
                where: { key },
                include: { purchaseRequest: { include: { supplier: true } } }
            });
            if (receipt) {
                if (receipt.requestHash !== reqHash) {
                    throw new HttpError(409, 'Khóa idempotency đã được sử dụng với nội dung PR khác.', 'IDEMPOTENCY_CONFLICT');
                }
                replayedRequests.push({
                    purchaseRequestId: receipt.purchaseRequest.id,
                    requestNumber: receipt.purchaseRequest.requestNumber,
                    requestStatus: receipt.purchaseRequest.status,
                    supplierId: group.supplierId,
                    supplierName: receipt.purchaseRequest.supplier?.name ?? '',
                    lines: group.lines
                });
            } else {
                allReplayed = false;
            }
        }
        if (allReplayed && replayedRequests.length === preparedPlan.groups.length) {
            return { status: 'CREATED', replayed: true, snapshotDigest: input.snapshotDigest, solutionDigest: input.solutionDigest, requests: replayedRequests };
        }
        if (digest !== input.snapshotDigest) return blocked('SNAPSHOT_CHANGED', 'Dữ liệu tồn kho hoặc báo giá đã thay đổi; cần giải lại MILP.');
        const action = await tx.agentLog.findFirst({ where: { action: 'AGENT_MILP_ACTION_SELECTED',
            reference_type: 'AgentProcurementMilp', reference_id: input.actionGraphId, result: 'SUCCESS',
            createdBy: input.actorId === 'SYSTEM_READ_ONLY' ? null : input.actorId, fallback_used: false }, orderBy: { triggered_at: 'desc' } });
        const args = { actionGraphId: input.actionGraphId, snapshotDigest: digest, solutionDigest: input.solutionDigest };
        const proof = selectedNativeSchema.safeParse(parseJson(action?.output, 65536));
        if (!action || Math.abs(Date.now() - action.triggered_at.getTime()) > 60000 ||
            !isDeepStrictEqual(parseJson(action.input, 1048576), { actorId: input.actorId, sources: input.sources, ...args }) ||
            !proof.success || !isDeepStrictEqual(proof.data.toolsExposed, ['createOptimizedPendingRequests']) ||
            !isDeepStrictEqual(proof.data.validatedArguments, args))
            return blocked('DRAFT_ACTION_UNVERIFIED', 'Chưa có lời gọi công cụ tạo PR được xác minh.');
        const plan = preparedPlan;
        if (plan.status !== 'OPTIMAL' || !plan.groups.length)
            return blocked('PROCUREMENT_NOT_OPTIMAL', plan.reason ?? 'Không có nhu cầu nhập.');
        if (sha({ groups: plan.groups, totalCost: plan.totalCost }) !== input.solutionDigest)
            return blocked('SNAPSHOT_CHANGED', 'Phương án MILP đã thay đổi; chưa tạo PR.');
        const selectedOffers = new Set(plan.groups.flatMap(group => group.lines.map(line => line.offerId)));
        const checkOfferClock = () => {
            const now = Date.now();
            if (snapshot.problem.offers.some(o => selectedOffers.has(o.offerId) &&
                (!o.quoteValidUntil || Date.parse(o.quoteValidUntil) <= now || !o.deliveryAt || Date.parse(o.deliveryAt) < now)))
                return blocked('SNAPSHOT_CHANGED', 'Báo giá hoặc lịch giao đã hết hiệu lực.');
        };
        checkOfferClock();
        const requests = [];
        for (const group of plan.groups) {
            const existingReplayed = replayedRequests.find(r => r.supplierId === group.supplierId);
            if (existingReplayed) {
                requests.push(existingReplayed);
                continue;
            }
            if (group.subtotal >= 1000000000000)
                return blocked('DRAFT_AMOUNT_INVALID', 'Tổng giá trị PR vượt giới hạn lưu trữ.');
            const items = group.lines.map(line => {
                const info = lines.get(line.offerId)!;
                const quantity = info.itemType === 'INGREDIENT' ? line.packs : info.conversion.mul(line.packs).toNumber();
                checkAmount(quantity, info.price);
                const notes = info.notes + ' Tối ưu MILP theo báo giá còn hiệu lực; cần ADMIN duyệt.';
                return { info, quantity, unitPrice: info.price, notes };
            });
            const notes = 'MILP: tiền hàng ' + group.subtotal / 100 + ' VND, vận chuyển ' + group.shipping / 100 +
                ' VND, tổng dự kiến ' + group.total / 100 + ' VND. Thanh toán: ' + group.paymentTerms +
                '. PR chỉ gồm tiền hàng; phí vận chuyển là điều kiện đã lưu, chưa phải hóa đơn.';
            const request = await persistPendingPurchaseRequest(tx, { supplierId: group.supplierId,
                demandSourceKey: idempotencyKeyForGroup(group.supplierId), aiGenerated: true, notes,
                items: items.map(({ info, quantity, unitPrice, notes }) => ({
                    ingredientId: info.itemType === 'INGREDIENT' ? info.itemId : undefined,
                    inventoryId: info.inventoryId, quantity, unitPrice: unitPrice.toNumber(), notes
                })) }, null, 'AI-' + randomUUID(), items.map(({ info, quantity, unitPrice, notes }) => ({
                    ...(info.itemType === 'INGREDIENT' ? { ingredient: { connect: { id: info.itemId } } } : {
                        inventory: { connect: { id: info.inventoryId! } }, product: { connect: { id: info.itemId } }
                    }), quantity, unitPrice, notes
                })));
            await tx.agentLog.create({ data: { action: 'AGENT_PENDING_PR_CREATED', result: 'SUCCESS', fallback_used: false,
                createdBy: input.actorId === 'SYSTEM_READ_ONLY' ? null : input.actorId,
                reference_type: 'PurchaseRequest', reference_id: request.id, reasoning: notes,
                input: JSON.stringify({ ...args, sources: input.sources, executionPrincipal: input.actorId, idempotencyKey: idempotencyKeyForGroup(group.supplierId) }),
                output: JSON.stringify({ purchaseRequestId: request.id, status: 'PENDING', group }) } });
            await tx.agentPurchaseCommandReceipt.create({
                data: {
                    key: idempotencyKeyForGroup(group.supplierId),
                    requestHash: computeCommitRequestHash(
                        group.supplierId,
                        items.map(i => ({ itemId: i.info.itemId, qty: i.quantity, supplierId: group.supplierId, unitPrice: i.unitPrice.toFixed(2) }))
                    ),
                    purchaseRequestId: request.id
                }
            });
            requests.push({ purchaseRequestId: request.id, requestNumber: request.requestNumber,
                requestStatus: request.status, supplierId: group.supplierId, supplierName: request.supplier!.name,
                lines: group.lines });
        }
        checkOfferClock();
        return { status: 'CREATED', replayed: false, snapshotDigest: digest, solutionDigest: input.solutionDigest, requests };
    }, { isolationLevel: 'Serializable', timeout: 45000 });
    } finally {
        console.info(`[ProcurementCommit] transactionDurationMs=${Date.now() - txStartedAt}`);
    }
}

export async function reconcileProcurementCommit(params: { idempotencyKey?: string; scanSessionId?: string }) {
    const where = params.idempotencyKey
        ? { key: params.idempotencyKey }
        : params.scanSessionId
            ? { key: { startsWith: `scan:${params.scanSessionId}:` } }
            : null;
    if (!where) throw new HttpError(400, 'Cần idempotencyKey hoặc scanSessionId để đối soát.');
    const receipts = await prisma.agentPurchaseCommandReceipt.findMany({
        where,
        include: { purchaseRequest: { include: { supplier: true } } },
        orderBy: { createdAt: 'asc' }
    });
    return {
        found: receipts.length > 0,
        requests: receipts.map(r => ({
            idempotencyKey: r.key,
            requestHash: r.requestHash,
            purchaseRequestId: r.purchaseRequest.id,
            requestNumber: r.purchaseRequest.requestNumber,
            requestStatus: r.purchaseRequest.status,
            supplierId: r.purchaseRequest.supplierId,
            supplierName: r.purchaseRequest.supplier?.name ?? ''
        }))
    };
}
