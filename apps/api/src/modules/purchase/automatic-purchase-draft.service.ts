import { createHash, randomUUID } from 'node:crypto';
import { Prisma, prisma } from '@cafe-project/database';
import { z } from 'zod';
import { HttpError } from '../../common/http-error';
import { lockAutomaticIngredientSource, verifyAndLockAutomaticNeed,
    lockProductPurchaseSource, ensureNoProductPurchaseInProgress } from './purchase-need.guard';

const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9:_-]{0,119}$/);
export const automaticDraftSchema = z.strictObject({
    actorId: id, auditId: id, itemType: z.enum(['INGREDIENT', 'PRODUCT']), itemId: id
});
type Input = z.infer<typeof automaticDraftSchema>;
type Authority = { requesterId: string; scanSessionId?: string };
type Tx = Prisma.TransactionClient;
const sha = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const eventSchema = z.object({ node: z.string(), status: z.string() });
const decimal = z.string().regex(/^\d+(\.\d+)?$/);
const auditSchema = z.object({
    graphId: z.string().regex(/^[a-f0-9]{64}$/), requestId: z.uuid(), scanSessionId: z.string(),
    status: z.enum(['SUCCEEDED', 'HELD_POLICY']), checkpointDurable: z.literal(true),
    readOnly: z.literal(true),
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

/** The Agent may request a PENDING PR for a verified item, but cannot supply
 * quantity, price, supplier, approver or status. Backend re-reads all of these
 * under the canonical stock/purchasing locks, and records the graph lineage.
 */
export async function createAutomaticPurchaseDraft(input: Input, authority: Authority) {
    return prisma.$transaction(async tx => {
        const requester = await tx.user.findUnique({ where: { id: authority.requesterId },
            select: { id: true, isActive: true, role: true } });
        if (!requester?.isActive || !['ADMIN', 'STAFF'].includes(requester.role))
            throw new HttpError(403, 'Chưa xác định được người phụ trách yêu cầu tự động.', 'DRAFT_REQUESTER_UNAVAILABLE');
        if ((await tx.systemSetting.findUnique({ where: { key: 'ai.enabled' } }))?.value === 'false')
            return blocked('AI_DISABLED', 'AI Agent đang bị tắt.');
        const log = await tx.agentLog.findUnique({ where: { id: input.auditId } });
        const actions = input.itemType === 'PRODUCT' ? ['AGENT_LANGGRAPH_PRODUCT_READONLY_HELD'] :
            ['AGENT_LANGGRAPH_READONLY', 'AGENT_LANGGRAPH_READONLY_HELD'];
        if (!log || !actions.includes(log.action) || log.reference_type !== 'AgentGraphReadOnly' ||
            (input.actorId === 'SYSTEM_READ_ONLY' ? log.createdBy !== null : log.createdBy !== input.actorId) ||
            log.fallback_used) return blocked('GRAPH_EVIDENCE_UNVERIFIED', 'Nhật ký phân tích không thuộc phạm vi được phép.');
        const graph = auditSchema.safeParse(parseJson(log.output, 1048576));
        if (!graph.success || graph.data.graphId !== log.reference_id ||
            sha([input.actorId, graph.data.requestId]) !== graph.data.graphId ||
            (authority.scanSessionId && graph.data.scanSessionId !== authority.scanSessionId))
            return blocked('GRAPH_EVIDENCE_UNVERIFIED', 'Không xác minh được liên kết phiên phân tích.');
        const audit = graph.data;
        const ingredient = input.itemType === 'INGREDIENT' ? audit.perception?.find(row => row.ingredientId === input.itemId) : undefined;
        const product = input.itemType === 'PRODUCT' ? audit.productEvidence?.find(row => row.productId === input.itemId) : undefined;
        if (!ingredient && !product) return blocked('GRAPH_SCOPE_INVALID', 'Mặt hàng không nằm trong kết quả phân tích đã lưu.');
        const source = 'agent-draft:' + sha([audit.graphId, input.itemType, input.itemId]);
        if (ingredient) await lockAutomaticIngredientSource(tx, input.itemId);
        else await lockProductPurchaseSource(tx, product!.inventoryId);
        const existing = await tx.purchaseRequest.findUnique({ where: { demandSourceKey: source }, select: { id: true } });
        if (existing) return { status: 'EXISTS' as const, purchaseRequestId: existing.id,
            message: 'Phiên phân tích này đã tạo yêu cầu; không tạo trùng.' };
        if (Date.now() - log.triggered_at.getTime() > 300000 || log.triggered_at.getTime() > Date.now() + 1000)
            return blocked('GRAPH_EVIDENCE_STALE', 'Phiên phân tích đã cũ. Cần quét tồn kho lại.');
        const checkpointKey = process.env.AGENT_GRAPH_PG_CHECKPOINT_KEY || 'agent.workflow.checkpoint.v1';
        const checkpoint = await tx.systemSetting.findUnique({ where: { key: checkpointKey } });
        const envelope = z.object({ version: z.literal(1), digest: z.string(),
            state: z.object({ graphRuns: z.record(z.string(), z.unknown()) }).passthrough() })
            .safeParse(parseJson(checkpoint?.value, 8 * 1024 * 1024));
        // Digest the ORIGINAL parsed state (no schema field stripping/reordering).
        const original = parseJson(checkpoint?.value, 8 * 1024 * 1024) as { state?: unknown };
        if (!envelope.success || sha(original.state) !== envelope.data.digest)
            return blocked('GRAPH_CHECKPOINT_INVALID', 'Checkpoint của Agent không hợp lệ.');
        const run = z.object({ actorId: id, requestId: z.uuid(), status: z.string(),
            trace: z.array(eventSchema) }).safeParse(envelope.data.state.graphRuns[audit.graphId]);
        if (!run.success || run.data.actorId !== input.actorId || run.data.requestId !== audit.requestId ||
            run.data.status !== audit.status)
            return blocked('GRAPH_CHECKPOINT_INVALID', 'Checkpoint không khớp nhật ký phân tích.');
        const observed = (node: string, status: string) =>
            run.data.trace.some(event => event.node === node && event.status === status);
        let terms: { supplierId: string; quantity: number; unitPrice: Prisma.Decimal;
            ingredientId?: string; productId?: string; inventoryId?: string; notes: string };
        if (ingredient) {
            if (!observed('perception_collection', 'LOT_AWARE_READ_VERIFIED') ||
                !observed('inventory_analysis', 'ANALYSIS_VERIFIED') ||
                !observed('backend_demand_risk', 'BACKEND_READ_REVIEW_ONLY'))
                return blocked('GRAPH_ANALYSIS_INCOMPLETE', 'Chưa xác minh đủ dữ liệu phân tích nguyên liệu.');
            const need = await verifyAndLockAutomaticNeed(tx, input.itemId);
            if (need.rowVersion !== ingredient.rowVersion || need.movementCursor !== ingredient.movementCursor ||
                !new Prisma.Decimal(need.available).eq(ingredient.availableQuantity) ||
                !new Prisma.Decimal(need.threshold).eq(ingredient.thresholdQuantity))
                return blocked('DRAFT_SOURCE_CHANGED', 'Tồn kho đã thay đổi. Cần phân tích lại.');
            const row = await tx.ingredient.findUniqueOrThrow({ where: { id: input.itemId } });
            const links = await tx.supplierIngredient.findMany({ where: { ingredientId: row.id,
                supplier: { status: 'ACTIVE', deletedAt: null } },
                orderBy: [{ isPreferred: 'desc' }, { pricePerBaseUnit: 'asc' }, { leadTimeDays: 'asc' }, { id: 'asc' }] });
            const link = links.find(l => l.purchaseUnit.trim() && l.conversionTargetUnit === row.baseUnit &&
                l.conversionQuantity.gt(0) && l.pricePerBaseUnit.gt(0) && l.minOrderQuantity > 0);
            if (!link) return blocked('DRAFT_SUPPLIER_MISSING', 'Chưa có nhà cung cấp nguyên liệu với giá và quy cách hợp lệ.');
            const deficit = new Prisma.Decimal(need.threshold).minus(need.available);
            const quantity = Math.max(link.minOrderQuantity, deficit.div(link.conversionQuantity).ceil().toNumber());
            const unitPrice = link.pricePerBaseUnit.mul(link.conversionQuantity).toDecimalPlaces(2);
            terms = { supplierId: link.supplierId, ingredientId: row.id, quantity, unitPrice,
                notes: `Tồn khả dụng ${need.available} ${row.baseUnit}, ngưỡng ${need.threshold} ${row.baseUnit}. Thiếu ${deficit} ${row.baseUnit}. Đề xuất tối thiểu ${quantity} ${link.purchaseUnit} = ${link.conversionQuantity.mul(quantity)} ${row.baseUnit} theo quy cách/MOQ đã lưu.` };
        } else {
            if (!observed('product_collector', 'BACKEND_READ_VERIFIED') ||
                !run.data.trace.some(event => event.node === 'product_analysis' &&
                    ['ANALYSIS_VERIFIED', 'POLICY_HOLD'].includes(event.status)))
                return blocked('GRAPH_ANALYSIS_INCOMPLETE', 'Chưa xác minh đủ dữ liệu phân tích sản phẩm.');
            const evidence = product!;
            const inv = await tx.inventory.findUnique({ where: { id: evidence.inventoryId },
                include: { product: true, batches: true } });
            if (!inv || inv.productId !== input.itemId || inv.product.requiresRecipe ||
                !inv.product.isActive || inv.product.deletedAt || inv.product.pendingDeleteUntil)
                return blocked('DRAFT_PRODUCT_INVALID', 'Sản phẩm đóng gói không còn hợp lệ.');
            const total = inv.batches.reduce((n, b) => n + b.quantity, 0);
            const usable = inv.batches.filter(b => b.expirationDate.getTime() > Date.now())
                .reduce((n, b) => n + b.quantity, 0) - inv.reservedStock;
            if (total !== inv.quantity || inv.batches.some(b => b.quantity < 0) || inv.reservedStock < 0 || usable < 0 ||
                evidence.physical !== inv.quantity || evidence.reserved !== inv.reservedStock ||
                evidence.usable !== usable || evidence.minThreshold !== inv.minThreshold || evidence.unit !== inv.unit)
                return blocked('DRAFT_SOURCE_CHANGED', 'Tồn kho hoặc các lô sản phẩm đã thay đổi/chưa khớp.');
            const deficit = inv.minThreshold - usable;
            if (deficit <= 0) return blocked('NO_SHORTAGE', 'Sản phẩm không còn thiếu so với ngưỡng.');
            await ensureNoProductPurchaseInProgress(tx, inv.id, inv.productId);
            const links = await tx.supplierProduct.findMany({ where: { productId: inv.productId,
                supplier: { status: 'ACTIVE', deletedAt: null } },
                orderBy: [{ isPreferred: 'desc' }, { price: 'asc' }, { leadTimeDays: 'asc' }, { id: 'asc' }] });
            const link = links.find(l => l.purchaseUnit?.trim() && l.conversionTargetUnit === inv.unit &&
                Number.isSafeInteger(l.conversionQuantity) && l.conversionQuantity! > 0 && l.price.gt(0) && l.minOrderQuantity > 0);
            if (!link) return blocked('DRAFT_SUPPLIER_MISSING', 'Chưa có nhà cung cấp sản phẩm với giá và quy cách nguyên hợp lệ.');
            // Existing product PR/MOQ/price are in inventory units, not packs.
            const pack = link.conversionQuantity!;
            const quantity = Math.ceil(Math.max(deficit, link.minOrderQuantity) / pack) * pack;
            terms = { supplierId: link.supplierId, productId: inv.productId, inventoryId: inv.id,
                quantity, unitPrice: link.price,
                notes: `Tồn khả dụng ${usable} ${inv.unit}, ngưỡng ${inv.minThreshold} ${inv.unit}. Thiếu ${deficit} ${inv.unit}. Đề xuất ${quantity / pack} ${link.purchaseUnit} = ${quantity} ${inv.unit} theo quy cách/MOQ đã lưu.` };
        }
        checkAmount(terms.quantity, terms.unitPrice);
        const notes = terms.notes + ' Căn cứ: thiếu hụt đến ngưỡng tồn kho; không phải dự báo đã kiểm chứng. Khả năng giao hàng và hạn sử dụng phải được ADMIN kiểm tra.';
        const request = await tx.purchaseRequest.create({ data: {
            requestNumber: 'AI-' + randomUUID(), status: 'PENDING', aiGenerated: true,
            requestedBy: requester.id, supplierId: terms.supplierId, demandSourceKey: source,
            demandHash: sha({ source, ...terms, unitPrice: terms.unitPrice.toString() }),
            notes, totalAmount: terms.unitPrice.mul(terms.quantity),
            items: { create: { ingredientId: terms.ingredientId, inventoryId: terms.inventoryId,
                productId: terms.productId, quantity: terms.quantity, unitPrice: terms.unitPrice, notes } }
        }, select: { id: true } });
        await tx.agentLog.create({ data: {
            action: 'AGENT_PENDING_PR_CREATED', result: 'SUCCESS', fallback_used: false,
            createdBy: requester.id, reference_type: 'PurchaseRequest', reference_id: request.id,
            input: JSON.stringify({ graphId: audit.graphId, auditId: input.auditId, itemType: input.itemType, itemId: input.itemId }),
            output: JSON.stringify({ purchaseRequestId: request.id, status: 'PENDING', policy: 'VERIFIED_THRESHOLD_REVIEW_V1' }),
            reasoning: notes
        } });
        return { status: 'CREATED' as const, purchaseRequestId: request.id, message: 'Đã tạo yêu cầu nhập hàng chờ ADMIN duyệt.' };
    }, { timeout: 20000 });
}
