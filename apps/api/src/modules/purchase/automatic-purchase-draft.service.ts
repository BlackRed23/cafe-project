import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { Prisma, prisma } from '@cafe-project/database';
import { z } from 'zod';
import { HttpError } from '../../common/http-error';
import { lockAutomaticIngredientSource, verifyAndLockAutomaticNeed,
    lockProductPurchaseSource, ensureNoProductPurchaseInProgress } from './purchase-need.guard';
import { persistPendingPurchaseRequest } from './purchase.repository';
import { getUnitConversionFactor, isKnownUnit } from '../../common/unit-conversion';

const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9:_-]{0,119}$/);
export const automaticDraftSchema = z.strictObject({
    actorId: id, auditId: id, itemType: z.enum(['INGREDIENT', 'PRODUCT']), itemId: id,
    planHash: z.string().regex(/^[a-f0-9]{64}$/), actionGraphId: z.string().regex(/^[a-f0-9]{64}$/)
});
type Input = z.infer<typeof automaticDraftSchema>;
type Authority = { requesterId: string; scanSessionId?: string };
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

type DraftTerms = { supplierId: string; quantity: number; unitPrice: Prisma.Decimal;
            ingredientId?: string; productId?: string; inventoryId?: string; notes: string };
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

async function resolveDraftTerms(tx: Prisma.TransactionClient, itemType: Input['itemType'], itemId: string,
    ingredient?: NonNullable<z.infer<typeof auditSchema>['perception']>[number],
    product?: NonNullable<z.infer<typeof auditSchema>['productEvidence']>[number]): Promise<DraftTerms> {
    let terms: DraftTerms;
    if (itemType === 'INGREDIENT') {
            const need = await verifyAndLockAutomaticNeed(tx, itemId);
            if (ingredient && (need.rowVersion !== ingredient.rowVersion || need.movementCursor !== ingredient.movementCursor ||
                !new Prisma.Decimal(need.available).eq(ingredient.availableQuantity) ||
                !new Prisma.Decimal(need.threshold).eq(ingredient.thresholdQuantity)))
                return blocked('DRAFT_SOURCE_CHANGED', 'Tồn kho đã thay đổi. Cần phân tích lại.');
            const row = await tx.ingredient.findUniqueOrThrow({ where: { id: itemId } });
            const links = await tx.supplierIngredient.findMany({ where: { ingredientId: row.id,
                supplier: { status: 'ACTIVE', deletedAt: null } },
                orderBy: [{ isPreferred: 'desc' }, { pricePerBaseUnit: 'asc' }, { leadTimeDays: 'asc' }, { id: 'asc' }] });
            const link = links.find(l => l.conversionTargetUnit === row.baseUnit &&
                validPack(l.purchaseUnit, row.baseUnit, l.conversionQuantity, false) &&
                l.pricePerBaseUnit.gt(0) && l.minOrderQuantity > 0);
            if (!link) return blocked(links.length ? 'DRAFT_SUPPLIER_TERMS_INVALID' : 'DRAFT_SUPPLIER_MISSING',
                links.length ? 'Nhà cung cấp nguyên liệu chưa có giá, MOQ hoặc quy cách hợp lệ.' : 'Chưa có nhà cung cấp nguyên liệu đang hoạt động.');
            const deficit = new Prisma.Decimal(need.threshold).minus(need.available);
            const quantity = Math.max(link.minOrderQuantity, deficit.div(link.conversionQuantity).ceil().toNumber());
            const unitPrice = link.pricePerBaseUnit.mul(link.conversionQuantity).toDecimalPlaces(2);
            terms = { supplierId: link.supplierId, ingredientId: row.id, quantity, unitPrice,
                notes: `Tồn khả dụng ${need.available} ${row.baseUnit}, ngưỡng ${need.threshold} ${row.baseUnit}. Thiếu ${deficit} ${row.baseUnit}. Đề xuất tối thiểu ${quantity} ${link.purchaseUnit} = ${link.conversionQuantity.mul(quantity)} ${row.baseUnit} theo quy cách/MOQ đã lưu.` };
    } else {
            const evidence = product;
            const inv = await tx.inventory.findUnique({ where: { productId: itemId },
                include: { product: true, batches: true } });
            if (!inv || inv.productId !== itemId || inv.product.requiresRecipe ||
                !inv.product.isActive || inv.product.deletedAt || inv.product.pendingDeleteUntil)
                return blocked('DRAFT_PRODUCT_INVALID', 'Sản phẩm đóng gói không còn hợp lệ.');
            const total = inv.batches.reduce((n, b) => n + b.quantity, 0);
            const usable = inv.batches.filter(b => b.expirationDate.getTime() > Date.now())
                .reduce((n, b) => n + b.quantity, 0) - inv.reservedStock;
            if (total !== inv.quantity || inv.batches.some(b => b.quantity < 0) || inv.reservedStock < 0 || usable < 0 ||
                evidence && (evidence.inventoryId !== inv.id || evidence.physical !== inv.quantity || evidence.reserved !== inv.reservedStock ||
                evidence.usable !== usable || evidence.minThreshold !== inv.minThreshold || evidence.unit !== inv.unit))
                return blocked('DRAFT_SOURCE_CHANGED', 'Tồn kho hoặc các lô sản phẩm đã thay đổi/chưa khớp.');
            const deficit = inv.minThreshold - usable;
            if (deficit <= 0) return blocked('NO_SHORTAGE', 'Sản phẩm không còn thiếu so với ngưỡng.');
            await ensureNoProductPurchaseInProgress(tx, inv.id, inv.productId);
            const links = await tx.supplierProduct.findMany({ where: { productId: inv.productId,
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
            const quantity = Math.ceil(Math.max(deficit, link.minOrderQuantity) / pack) * pack;
            terms = { supplierId: link.supplierId, productId: inv.productId, inventoryId: inv.id,
                quantity, unitPrice: link.price,
                notes: `Tồn khả dụng ${usable} ${inv.unit}, ngưỡng ${inv.minThreshold} ${inv.unit}. Thiếu ${deficit} ${inv.unit}. Đề xuất ${quantity / pack} ${link.purchaseUnit} = ${quantity} ${inv.unit} theo quy cách/MOQ đã lưu.` };
    }
    checkAmount(terms.quantity, terms.unitPrice);
    return terms;
}


/** Preview only: same locks, terms and shortage policy as the canonical PENDING writer.
 * No purchase request, approval, supplier order or inventory mutation. */
export async function readAutomaticPurchasePlan(itemType: Input['itemType'], itemId: string) {
    return prisma.$transaction(async tx => {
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
                    updatedAt: true, aiGenerated: true } } }, orderBy: { id: 'asc' }, take: 101 });
        if (rows.length > 100)
            return { ...base, decision: 'BLOCKED' as const, reason: 'REQUEST_LIMIT_EXCEEDED', requests: [], plan: null };
        const requests = rows.map(row => ({ ...row.request, updatedAt: row.request.updatedAt.toISOString(),
            quantity: row.quantity, quantityReceived: row.quantityReceived, unitPrice: row.unitPrice?.toString() ?? null }));
        if (requests.length)
            return { ...base, decision: 'EXISTING' as const, reason: 'ACTIVE_REQUEST_EXISTS', requests, plan: null };
        try {
            const terms = await resolveDraftTerms(tx, itemType, itemId);
            const supplier = await tx.supplier.findUniqueOrThrow({ where: { id: terms.supplierId },
                select: { name: true } });
            return { ...base, decision: 'READY' as const, reason: null, requests,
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
export async function createAutomaticPurchaseDraft(input: Input, authority: Authority) {
    return prisma.$transaction(async tx => {
        const requester = await tx.user.findUnique({ where: { id: authority.requesterId },
            select: { id: true, isActive: true, role: true } });
        if (!requester?.isActive || requester.role !== 'ADMIN' || requester.id !== input.actorId)
            throw new HttpError(403, 'Chưa xác định được người phụ trách yêu cầu tự động.', 'DRAFT_REQUESTER_UNAVAILABLE');
        if ((await tx.systemSetting.findUnique({ where: { key: 'ai.enabled' } }))?.value === 'false')
            return blocked('AI_DISABLED', 'AI Agent đang bị tắt.');
        const log = await tx.agentLog.findUnique({ where: { id: input.auditId } });
        const actions = input.itemType === 'PRODUCT' ? ['AGENT_LANGGRAPH_PRODUCT_READONLY'] : ['AGENT_LANGGRAPH_READONLY'];
        if (!log || !actions.includes(log.action) || log.reference_type !== 'AgentGraphReadOnly' ||
            log.createdBy !== input.actorId || log.result !== 'SUCCESS' ||
            log.fallback_used) return blocked('GRAPH_EVIDENCE_UNVERIFIED', 'Nhật ký phân tích không thuộc phạm vi được phép.');
        const graph = auditSchema.safeParse(parseJson(log.output, 1048576));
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
        const checkpointKey = process.env.AGENT_GRAPH_PG_CHECKPOINT_KEY || 'agent.workflow.checkpoint.v1';
        const checkpoint = await tx.systemSetting.findUnique({ where: { key: checkpointKey } });
        const rawCheckpoint = parseJson(checkpoint?.value, 8 * 1024 * 1024);
        const envelope = z.object({ version: z.literal(1), digest: z.string(),
            state: z.object({ graphRuns: z.record(z.string(), z.unknown()) }).passthrough() })
            .safeParse(rawCheckpoint);
        // Digest the ORIGINAL parsed state (no schema field stripping/reordering).
        const original = rawCheckpoint as { state?: unknown };
        if (!envelope.success || sha(original.state) !== envelope.data.digest)
            return blocked('GRAPH_CHECKPOINT_INVALID', 'Checkpoint của Agent không hợp lệ.');
        const run = z.object({ actorId: id, requestId: z.uuid(), status: z.string(),
            trace: z.array(eventSchema) }).safeParse(envelope.data.state.graphRuns[audit.graphId]);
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
            isDeepStrictEqual(event.purchasePlan, plan));
        if (selectionIndex < 0 || observationIndex <= selectionIndex ||
            !readTools.every(tool => trace.some((event, index) => index > selectionIndex && index < observationIndex &&
                event.node === 'tool_registry' && event.status === 'BACKEND_READ_VALIDATED' && event.tool === tool)) ||
            planSelectionIndex <= observationIndex || planIndex <= planSelectionIndex ||
            !trace.slice(planIndex + 1).some(event => event.node === 'audit' && event.status === 'CHECKPOINTED'))
            return blocked('GRAPH_ANALYSIS_INCOMPLETE', 'Chưa đủ bằng chứng đọc tồn kho và lập kế hoạch bằng Native Tool Calling.');
        const actionRun = z.object({ actorId: id, requestId: z.uuid(), inputHash: z.string(),
            status: z.literal('RUNNING'), trace: z.array(eventSchema) })
            .safeParse(envelope.data.state.graphRuns[input.actionGraphId]);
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
            if (existing.requestedBy !== requester.id || !existing.aiGenerated || !existing.supplierId || !existing.supplier ||
                existing.items.length !== 1 || !line || (ingredient ? line.ingredientId !== input.itemId : line.productId !== input.itemId))
                return blocked('GRAPH_SCOPE_INVALID', 'Yêu cầu đã lưu không khớp mặt hàng.');
            return { status: 'EXISTS' as const, purchaseRequestId: existing.id, requestNumber: existing.requestNumber,
                requestStatus: existing.status, supplierId: existing.supplierId, supplierName: existing.supplier.name,
                quantity: line.quantity, unitPrice: line.unitPrice!.toFixed(2),
                message: 'Phiên phân tích này đã tạo yêu cầu; không tạo trùng.' };
        }
        const terms = await resolveDraftTerms(tx, input.itemType, input.itemId, ingredient, product);
        if (draftTermsHash(input.itemType, input.itemId, terms) !== input.planHash ||
            terms.supplierId !== plan.plan.supplierId || terms.quantity !== plan.plan.quantity ||
            terms.unitPrice.toFixed(2) !== plan.plan.unitPrice)
            return blocked('DRAFT_SOURCE_CHANGED', 'Nhu cầu hoặc điều kiện cung cấp đã thay đổi. Cần quét lại.');
        const notes = terms.notes + ' Căn cứ: thiếu hụt đến ngưỡng tồn kho; không phải dự báo đã kiểm chứng. Khả năng giao hàng và hạn sử dụng phải được ADMIN kiểm tra.';
        const line = { ingredientId: terms.ingredientId, inventoryId: terms.inventoryId,
            quantity: terms.quantity, unitPrice: terms.unitPrice.toNumber(), notes };
        const request = await persistPendingPurchaseRequest(tx, {
            supplierId: terms.supplierId, demandSourceKey: source, aiGenerated: true, notes, items: [line]
        }, requester.id, 'AI-' + randomUUID(), [{
            ...(terms.ingredientId ? { ingredient: { connect: { id: terms.ingredientId } } } : {
                inventory: { connect: { id: terms.inventoryId! } },
                product: { connect: { id: terms.productId! } }
            }),
            quantity: terms.quantity, unitPrice: terms.unitPrice, notes
        }]);
        await tx.agentLog.create({ data: {
            action: 'AGENT_PENDING_PR_CREATED', result: 'SUCCESS', fallback_used: false,
            createdBy: requester.id, reference_type: 'PurchaseRequest', reference_id: request.id,
            input: JSON.stringify({ graphId: audit.graphId, actionGraphId: input.actionGraphId, auditId: input.auditId,
                scanSessionId: audit.scanSessionId, itemType: input.itemType, itemId: input.itemId }),
            output: JSON.stringify({ purchaseRequestId: request.id, status: 'PENDING', policy: 'VERIFIED_THRESHOLD_REVIEW_V1' }),
            reasoning: notes
        } });
        return { status: 'CREATED' as const, purchaseRequestId: request.id, requestNumber: request.requestNumber,
            requestStatus: request.status, supplierId: terms.supplierId, supplierName: request.supplier!.name,
            quantity: terms.quantity, unitPrice: terms.unitPrice.toFixed(2),
            message: 'Đã tạo yêu cầu nhập hàng chờ ADMIN duyệt.' };
    }, { timeout: 20000 });
}
