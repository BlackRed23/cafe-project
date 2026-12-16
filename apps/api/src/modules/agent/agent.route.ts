import { Router, type Request } from 'express';
import { asyncHandler } from '../../common/async-handler';
import { validateBody } from '../../common/validate';
import { authenticate, requireRole } from '../auth/auth.middleware';
import {
    createPurchaseRequestFromRecommendation,
    getLogs,
    getRecommendations,
    recommendReorder,
    scanInventory
} from './agent.controller';
import { recommendReorderSchema, scanInventorySchema, startInventoryAnalysisSchema } from './agent.validator';
import {
    readPackagedInventoryAnalysisSnapshot,
    readPreparedInventoryAnalysisSnapshot
} from './inventory-analysis-evidence.service';
import { createPurchaseProposalRouter } from './purchase-proposal.route';
import { requireProposalService } from './purchase-proposal.route';
import { purchaseProposalService } from './purchase-proposal.service';
import { readIngredientDemandRisk } from './ingredient-demand-risk';
import { readDemandAnalysis } from './demand-analysis.read';
import { sendSuccess } from '../../common/response';
import { HttpError } from '../../common/http-error';
import { prisma, demandWindow, readVerifiedDemandLedger, readDemandForecast, consumedLedgerQuantity, DemandHistoryError } from '@cafe-project/database';
import { z } from 'zod';
import { createAgentFrontendSummaryRouter } from './agent-frontend-summary.route';
import { readIngredientSupplierEligibility } from '../supplier/supplier-eligibility.read';
import { createGraphPurchasingAdminRouter } from './graph-purchasing-admin';
import { getOpenPurchaseRequests, reconcilePurchaseDemand } from '../purchase/purchase.service';
import { authorizeRestrictedAgentRead } from './agent-read-attestation';
import { authorizeRestrictedAgentProductRead } from './agent-read-attestation';
import { createHash } from 'node:crypto';
import {
    automaticDraftSchema,
    createAutomaticPurchaseDraft, verifyAutomaticDraft,
    readAutomaticPurchasePlan,
    preliminaryPurchaseRequestSchema,
    createPreliminaryPurchaseRequest
} from '../purchase/automatic-purchase-draft.service';
import {
    createUnifiedPurchaseRequests,
    planUnifiedPurchaseRequests,
    purchaseItemRefSchema
} from '../purchase/purchase-intelligence.service';
import {
    aiPurchaseProposalStatusViaAgentService,
    proposePurchasesViaAgentService,
    retryFailedPurchaseScanViaAgentService,
    excludeFailedPurchaseScanViaAgentService,
    startInventoryAnalysisViaAgentService,
    getInventoryAnalysisStatusViaAgentService,
    retryFailedInventoryAnalysisViaAgentService
} from './agent.client';
import type { AuthenticatedRequest } from '../auth/auth.middleware';

const router = Router();
router.use(createAgentFrontendSummaryRouter());
router.use(createPurchaseProposalRouter());
router.use(createGraphPurchasingAdminRouter());
const adminOnly = [authenticate, requireRole(['ADMIN'])];
const readActor = async (req: Request, actorId: string, ingredientId: string) => {
    if (actorId === 'SYSTEM_READ_ONLY') {
        await authorizeRestrictedAgentRead(req, ingredientId);
        return;
    }
    const actor = await prisma.user.findUnique({ where: { id: actorId },
        select: { role: true, isActive: true } });
    if (!actor?.isActive || actor.role !== 'ADMIN') throw new HttpError(403, 'AGENT_READ_FORBIDDEN');
};
const agentReadQuery = z.strictObject({ actorId: z.string().trim().min(1).max(120) });
const unifiedPlanBodySchema = z.strictObject({
    actorId: z.string().trim().min(1).max(120),
    items: z.array(purchaseItemRefSchema).min(1).max(100),
    allowIncompleteSupplier: z.boolean().optional().default(true)
});
const unifiedCreateBodySchema = unifiedPlanBodySchema.extend({
    proofs: z.array(automaticDraftSchema.omit({ actorId: true }).extend({
        graphId: z.string().regex(/^[a-f0-9]{64}$/), attestation: z.string().max(2048).optional()
    })).min(1).max(100),
    demandSourceKey: z.string().trim().min(8).max(200).optional(),
    scanSessionId: z.string().trim().min(1).max(120).optional(),
    graphId: z.string().regex(/^[a-f0-9]{64}$/).optional()
});

router.post('/internal/unified-purchase-plan', requireProposalService,
    asyncHandler(async (req, res) => {
        const parsed = unifiedPlanBodySchema.safeParse(req.body);
        if (!parsed.success) throw new HttpError(400, 'Dữ liệu lập kế hoạch nhập hàng tổng hợp không hợp lệ.');
        if (parsed.data.actorId !== 'SYSTEM_READ_ONLY') {
            const actor = await prisma.user.findUnique({ where: { id: parsed.data.actorId }, select: { role: true, isActive: true } });
            if (!actor?.isActive || actor.role !== 'ADMIN') throw new HttpError(403, 'AGENT_READ_FORBIDDEN');
        }
        sendSuccess(res, 200, 'Đã đối chiếu nhu cầu và nhóm nhà cung cấp, chưa tạo chứng từ.',
            await planUnifiedPurchaseRequests({
                items: parsed.data.items,
                allowIncompleteSupplier: parsed.data.allowIncompleteSupplier
            }));
    }));

router.post('/internal/unified-purchase-requests', requireProposalService,
    asyncHandler(async (req, res) => {
        if (process.env.AGENT_AUTO_PENDING_PR !== 'YES') {
            throw new HttpError(403, 'Chưa bật tự động tạo PR.');
        }
        const parsed = unifiedCreateBodySchema.safeParse(req.body);
        if (!parsed.success) throw new HttpError(400, 'Dữ liệu lập yêu cầu nhập hàng tổng hợp không hợp lệ.');
        const isSystem = parsed.data.actorId === 'SYSTEM_READ_ONLY';
        if (!isSystem) {
            const actor = await prisma.user.findUnique({ where: { id: parsed.data.actorId }, select: { role: true, isActive: true } });
            if (!actor?.isActive || actor.role !== 'ADMIN') throw new HttpError(403, 'AGENT_READ_FORBIDDEN');
        }
        const { actorId, items, proofs } = parsed.data;
        const ordered = [...proofs].sort((a, b) => a.itemType.localeCompare(b.itemType) || a.itemId.localeCompare(b.itemId));
        if (new Set(items.map(i => i.itemType + ':' + i.itemId)).size !== items.length ||
            proofs.length !== items.length || !items.every(i => proofs.some(p => p.itemType === i.itemType && p.itemId === i.itemId)))
            throw new HttpError(400, 'Bằng chứng không khớp phạm vi nhập hàng.');
        const checked: { proof: Parameters<typeof verifyAutomaticDraft>[1];
            authority: Parameters<typeof verifyAutomaticDraft>[2]; graphId: string }[] = [];
        for (const { attestation, graphId, ...proof } of ordered) {
            const signed = { headers: { 'x-agent-read-attestation': attestation } };
            const claim = !isSystem ? undefined : proof.itemType === 'PRODUCT'
                ? await authorizeRestrictedAgentProductRead(signed, proof.itemId)
                : await authorizeRestrictedAgentRead(signed, proof.itemId);
            if (isSystem && !claim?.alertAttempt) throw new HttpError(403, 'FORBIDDEN');
            const authority = claim?.alertAttempt ? { scanSessionId: claim.scanSessionId, system: {
                attempt: claim.alertAttempt, event: claim.trigger === 'SCHEDULED' ? undefined :
                    { triggerType: claim.trigger, sourceId: claim.sourceId, actorId: claim.businessActorId! }
            } } : {};
            checked.push({ proof: { ...proof, actorId }, authority, graphId });
        }
        sendSuccess(res, 200, 'Đã xử lý lập yêu cầu nhập hàng tổng hợp chờ ADMIN duyệt.',
            await createUnifiedPurchaseRequests({
                actorId: isSystem ? null : parsed.data.actorId,
                items: parsed.data.items,
                demandSourceKey: parsed.data.demandSourceKey,
                expectedPlans: proofs,
                lineage: proofs.map(({ graphId, itemType, itemId, auditId, actionGraphId }) =>
                    ({ graphId, itemType, itemId, auditId, actionGraphId })),
                verify: async tx => {
                    for (const entry of checked) {
                        const graphId = await verifyAutomaticDraft(tx, entry.proof, entry.authority);
                        if (graphId !== entry.graphId) throw new HttpError(403, 'GRAPH_EVIDENCE_UNVERIFIED');
                    }
                },
                allowIncompleteSupplier: parsed.data.allowIncompleteSupplier,
                scanSessionId: parsed.data.scanSessionId,
                graphId: parsed.data.graphId
            }));
    }));

router.get('/internal/purchase-draft-plan/:itemType/:itemId', requireProposalService,
    asyncHandler(async (req, res) => {
        const query = agentReadQuery.safeParse(req.query);
        const scope = z.strictObject({
            itemType: z.enum(['INGREDIENT', 'PRODUCT']),
            itemId: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9:_-]{0,119}$/)
        }).safeParse(req.params);
        if (!query.success || !scope.success) throw new HttpError(400, 'Phạm vi lập yêu cầu nhập hàng không hợp lệ.');
        if (query.data.actorId === 'SYSTEM_READ_ONLY') {
            if (scope.data.itemType === 'PRODUCT') await authorizeRestrictedAgentProductRead(req, scope.data.itemId);
            else await authorizeRestrictedAgentRead(req, scope.data.itemId);
        } else await readActor(req, query.data.actorId, scope.data.itemId);
        sendSuccess(res, 200, 'Đã đối chiếu nhu cầu nhập hàng, chưa tạo chứng từ.',
            await readAutomaticPurchasePlan(scope.data.itemType, scope.data.itemId));
    }));
router.post('/internal/pending-purchase-requests', requireProposalService,
    asyncHandler(async (req, res) => {
        if (process.env.AGENT_AUTO_PENDING_PR !== 'YES') {
            throw new HttpError(403, 'Chưa bật tự động tạo PR.');
        }
        const draftParsed = automaticDraftSchema.safeParse(req.body);
        if (draftParsed.success) {
            let authority: {
                scanSessionId?: string;
                system?: { attempt: string; event?: { triggerType: 'ORDER_STOCK_CONSUMED' | 'STOCKTAKE_APPROVED' | 'INGREDIENT_IMPORTED' | 'INGREDIENT_WASTE' | 'INVENTORY_IMPORTED' | 'INVENTORY_ADJUSTED' | 'PURCHASE_RECEIVED' | 'SIMULATION_CHANGED'; sourceId: string; actorId: string } };
            } = {};
            if (draftParsed.data.actorId === 'SYSTEM_READ_ONLY') {
                const claim = draftParsed.data.itemType === 'PRODUCT'
                    ? await authorizeRestrictedAgentProductRead(req, draftParsed.data.itemId)
                    : await authorizeRestrictedAgentRead(req, draftParsed.data.itemId);
                if (!claim.alertAttempt) throw new HttpError(403, 'FORBIDDEN');
                authority = {
                    scanSessionId: claim.scanSessionId,
                    system: {
                        attempt: claim.alertAttempt,
                        event: claim.trigger === 'SCHEDULED' ? undefined : {
                            triggerType: claim.trigger,
                            sourceId: claim.sourceId,
                            actorId: claim.businessActorId!
                        }
                    }
                };
            } else {
                await readActor(req, draftParsed.data.actorId, draftParsed.data.itemId);
            }
            sendSuccess(res, 200, 'Đã lập PR chờ ADMIN duyệt.',
                await createAutomaticPurchaseDraft(draftParsed.data, authority));
            return;
        }
        const parsed = preliminaryPurchaseRequestSchema.safeParse(req.body);
        if (!parsed.success) {
            throw new HttpError(400, 'Dữ liệu lập yêu cầu nhập hàng không hợp lệ.');
        }
        let authority: {
            scanSessionId?: string;
            system?: { attempt: string; event?: { triggerType: 'ORDER_STOCK_CONSUMED' | 'STOCKTAKE_APPROVED' | 'INGREDIENT_IMPORTED' | 'INGREDIENT_WASTE' | 'INVENTORY_IMPORTED' | 'INVENTORY_ADJUSTED' | 'PURCHASE_RECEIVED' | 'SIMULATION_CHANGED'; sourceId: string; actorId: string } };
        } = {};
        if (parsed.data.actorId === 'SYSTEM_READ_ONLY') {
            const claim = parsed.data.itemType === 'PRODUCT'
                ? await authorizeRestrictedAgentProductRead(req, parsed.data.itemId)
                : await authorizeRestrictedAgentRead(req, parsed.data.itemId);
            if (!claim.alertAttempt) throw new HttpError(403, 'FORBIDDEN');
            authority = {
                scanSessionId: claim.scanSessionId,
                system: {
                    attempt: claim.alertAttempt,
                    event: claim.trigger === 'SCHEDULED' ? undefined : {
                        triggerType: claim.trigger,
                        sourceId: claim.sourceId,
                        actorId: claim.businessActorId!
                    }
                }
            };
        } else {
            await readActor(req, parsed.data.actorId, parsed.data.itemId);
        }
        sendSuccess(res, 200, 'Đã lập PR sơ bộ chờ ADMIN xác minh và duyệt.',
            await createPreliminaryPurchaseRequest(parsed.data, authority));
    }));
router.get('/internal/products/:productId/inventory-evidence', requireProposalService,
    asyncHandler(async (req, res) => {
        const parsed = agentReadQuery.safeParse(req.query);
        if (!parsed.success)
            throw new HttpError(403, 'AGENT_READ_FORBIDDEN');
        const productId = req.params.productId;
        if (parsed.data.actorId === 'SYSTEM_READ_ONLY') await authorizeRestrictedAgentProductRead(req, productId);
        else await readActor(req, parsed.data.actorId, productId);
        const inventory = await prisma.inventory.findUnique({ where: { productId },
            include: { product: { include: { supplierProducts: { include: { supplier: true } } } },
                batches: { orderBy: [{ expirationDate: 'asc' }, { id: 'asc' }] } } });
        if (!inventory || inventory.product.requiresRecipe !== false || !inventory.product.isActive || inventory.product.deletedAt)
            throw new HttpError(403, 'AGENT_READ_FORBIDDEN');
        const asOf = new Date();
        const { windowStart: since } = demandWindow(asOf, 30);
        const [requests, orders, demandHistory] = await Promise.all([
            prisma.purchaseRequestItem.findMany({ where: { productId,
                request: { status: { in: ['PENDING', 'APPROVED', 'SENT'] } } },
                select: { id: true, requestId: true, quantity: true, quantityReceived: true,
                    request: { select: { status: true } } } }),
            prisma.purchaseOrderItem.findMany({ where: { requestItem: { productId },
                purchaseOrder: { status: { notIn: ['CANCELLED', 'REJECTED', 'COMPLETED'] } } },
                select: { id: true, purchaseOrderId: true, quantityOrdered: true, quantityReceived: true,
                    conversionToBase: true } }),
            prisma.$transaction(async tx => ({
                consumed: await readVerifiedDemandLedger(tx, 'PRODUCT', productId, since, asOf),
                forecast: await readDemandForecast(tx, 'PRODUCT', productId, asOf)
            }),
                { isolationLevel: 'RepeatableRead', timeout: 4000 }).catch(error => {
                    if (error instanceof DemandHistoryError) throw new HttpError(409, error.code, 'BLOCKED');
                    throw error;
                })
        ]);
        const { consumed, forecast } = demandHistory;
        const physical = inventory.quantity, reserved = inventory.reservedStock;
        const batches = inventory.batches.map(batch => ({ id: batch.id, quantity: batch.quantity,
            expirationDate: batch.expirationDate.toISOString() }));
        if (physical < 0 || reserved < 0 || reserved > physical ||
            batches.reduce((sum, batch) => sum + batch.quantity, 0) !== physical)
            throw new HttpError(409, 'ANOMALOUS_INVENTORY');
        const evidence = {
            productId, inventoryId: inventory.id, sku: inventory.product.sku,
            unit: inventory.unit, physical, reserved, available: physical - reserved,
            minThreshold: inventory.minThreshold, batches,
            suppliers: inventory.product.supplierProducts.filter(link =>
                link.supplier.status === 'ACTIVE' && !link.supplier.deletedAt).map(link => ({
                supplierId: link.supplierId, leadTimeDays: link.leadTimeDays,
                minOrderQuantity: link.minOrderQuantity, purchaseUnit: link.purchaseUnit,
                conversionQuantity: link.conversionQuantity,
                conversionTargetUnit: link.conversionTargetUnit,
                price: Number(link.price) })).sort((a, b) => a.supplierId.localeCompare(b.supplierId)),
            openPurchaseRequests: requests.map(item => ({ requestItemId: item.id, requestId: item.requestId,
                status: item.request.status, outstanding: Math.max(0, item.quantity - item.quantityReceived) }))
                .sort((a, b) => a.requestItemId.localeCompare(b.requestItemId)),
            outstandingPurchaseOrders: orders.map(item => ({ purchaseOrderItemId: item.id,
                purchaseOrderId: item.purchaseOrderId,
                outstandingBase: Math.max(0, item.quantityOrdered - item.quantityReceived) *
                    Number(item.conversionToBase) }))
                .sort((a, b) => a.purchaseOrderItemId.localeCompare(b.purchaseOrderItemId)),
            consumed30d: consumedLedgerQuantity(consumed).toNumber(),
            consumptionMovements30d: consumed.length,
            forecast
        };
        const sourceVersion = createHash('sha256').update(JSON.stringify(evidence)).digest('hex');
        sendSuccess(res, 200, 'Verified product inventory evidence; read only.',
            { ...evidence, sourceVersion, capturedAt: new Date().toISOString() });
    }));
router.get('/internal/ingredients/:ingredientId/open-purchase-requests', requireProposalService,
    asyncHandler(async (req, res) => {
        const parsed = agentReadQuery.safeParse(req.query);
        if (!parsed.success) throw new HttpError(400, 'INVALID_AGENT_READ_PRINCIPAL');
        await readActor(req, parsed.data.actorId, req.params.ingredientId);
        sendSuccess(res, 200, 'Verified open purchase requests.',
            await getOpenPurchaseRequests(req.params.ingredientId));
    }));
router.get('/internal/ingredients/:ingredientId/reconcile-purchase-demand', requireProposalService,
    asyncHandler(async (req, res) => {
        const parsed = agentReadQuery.safeParse(req.query);
        if (!parsed.success) throw new HttpError(400, 'INVALID_AGENT_READ_PRINCIPAL');
        await readActor(req, parsed.data.actorId, req.params.ingredientId);
        sendSuccess(res, 200, 'Read-only purchase demand reconciliation.',
            await reconcilePurchaseDemand(req.params.ingredientId));
    }));

// Isolated read-only inventory analysis snapshots (P0: zero purchasing module access).
const internalInventoryAnalysisSnapshotQuery = z.strictObject({
    actorId: z.string().trim().min(1).max(120),
    ids: z.string().max(4000).optional()
});
const parseIdList = (raw?: string): string[] | undefined => {
    if (!raw || !raw.trim()) return undefined;
    const list = raw.split(',').map(v => v.trim()).filter(Boolean);
    if (list.some(id => !/^[A-Za-z0-9][A-Za-z0-9:_-]{0,119}$/.test(id))) {
        throw new HttpError(400, 'Danh sách mã mặt hàng không hợp lệ.');
    }
    return list;
};
router.get('/internal/inventory-analysis/packaged/snapshot', requireProposalService,
    asyncHandler(async (req, res) => {
        const parsed = internalInventoryAnalysisSnapshotQuery.safeParse(req.query);
        if (!parsed.success) throw new HttpError(400, 'INVALID_AGENT_READ_PRINCIPAL');
        const actor = await prisma.user.findUnique({ where: { id: parsed.data.actorId }, select: { role: true, isActive: true } });
        if (!actor?.isActive || actor.role !== 'ADMIN') throw new HttpError(403, 'AGENT_READ_FORBIDDEN');
        sendSuccess(res, 200, 'Verified packaged inventory analysis snapshot; read only.',
            await readPackagedInventoryAnalysisSnapshot(parseIdList(parsed.data.ids)));
    }));
router.get('/internal/inventory-analysis/prepared/snapshot', requireProposalService,
    asyncHandler(async (req, res) => {
        const parsed = internalInventoryAnalysisSnapshotQuery.safeParse(req.query);
        if (!parsed.success) throw new HttpError(400, 'INVALID_AGENT_READ_PRINCIPAL');
        const actor = await prisma.user.findUnique({ where: { id: parsed.data.actorId }, select: { role: true, isActive: true } });
        if (!actor?.isActive || actor.role !== 'ADMIN') throw new HttpError(403, 'AGENT_READ_FORBIDDEN');
        sendSuccess(res, 200, 'Verified prepared inventory analysis snapshot; read only.',
            await readPreparedInventoryAnalysisSnapshot(parseIdList(parsed.data.ids)));
    }));

// Dedicated ADMIN-only background Inventory Analysis endpoints (strictly separated from purchasing).
router.post('/inventory-analysis/packaged', ...adminOnly, validateBody(startInventoryAnalysisSchema),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
        const body = req.body as { productIds?: string[] };
        sendSuccess(res, 202, 'Đã tiếp nhận phiên phân tích kho sản phẩm đóng gói.',
            await startInventoryAnalysisViaAgentService('PACKAGED_INVENTORY_ANALYSIS', { productIds: body.productIds }, req.user!.id));
    }));
router.post('/inventory-analysis/prepared', ...adminOnly, validateBody(startInventoryAnalysisSchema),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
        const body = req.body as { ingredientIds?: string[] };
        sendSuccess(res, 202, 'Đã tiếp nhận phiên phân tích kho nguyên liệu và khả năng pha chế.',
            await startInventoryAnalysisViaAgentService('PREPARED_INVENTORY_ANALYSIS', { ingredientIds: body.ingredientIds }, req.user!.id));
    }));
router.get('/inventory-analysis/status', ...adminOnly,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
        const parsed = z.strictObject({
            purpose: z.enum(['PACKAGED_INVENTORY_ANALYSIS', 'PREPARED_INVENTORY_ANALYSIS']).optional(),
            sessionId: z.string().regex(/^inv_[0-9]+_[a-f0-9]{16}$/).optional()
        }).safeParse(req.query);
        if (!parsed.success || (!parsed.data.purpose && !parsed.data.sessionId)) {
            throw new HttpError(400, 'Tham số truy vấn phiên phân tích kho không hợp lệ.');
        }
        sendSuccess(res, 200, 'Trạng thái phiên phân tích kho.',
            await getInventoryAnalysisStatusViaAgentService(req.user!.id, parsed.data));
    }));
router.post('/inventory-analysis/:sessionId/retry-failed', ...adminOnly,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
        if (!/^inv_[0-9]+_[a-f0-9]{16}$/.test(req.params.sessionId)) {
            throw new HttpError(400, 'Mã phiên phân tích kho không hợp lệ.');
        }
        sendSuccess(res, 202, 'Đã đưa các mặt hàng thất bại vào hàng đợi phân tích lại.',
            await retryFailedInventoryAnalysisViaAgentService(req.params.sessionId, req.user!.id));
    }));

router.get('/logs', ...adminOnly, asyncHandler(getLogs));
router.get('/ai-purchase-proposal', ...adminOnly, asyncHandler(async (req: AuthenticatedRequest, res) => {
    sendSuccess(res, 200, 'Trạng thái đề xuất nhập hàng từ AI.', await aiPurchaseProposalStatusViaAgentService(req.user!.id, typeof req.query.sessionId === 'string' ? req.query.sessionId : undefined));
}));
router.post('/ai-purchase-proposal', ...adminOnly, asyncHandler(async (req: AuthenticatedRequest, res) => {
    sendSuccess(res, 202, 'Kết quả đề xuất nhập hàng từ AI.', await proposePurchasesViaAgentService(req.user!.id));
}));
router.post('/ai-purchase-proposal/:sessionId/retry-failed', ...adminOnly, asyncHandler(async (req: AuthenticatedRequest, res) => {
    sendSuccess(res, 200, 'Đã đưa các mặt hàng lỗi kỹ thuật vào hàng đợi thử lại.', await retryFailedPurchaseScanViaAgentService(req.params.sessionId, req.user!.id));
}));
router.post('/ai-purchase-proposal/:sessionId/exclude-failed', ...adminOnly, asyncHandler(async (req: AuthenticatedRequest, res) => {
    sendSuccess(res, 200, 'Đã loại các mặt hàng lỗi kỹ thuật và tiếp tục tổng hợp phần còn lại.', await excludeFailedPurchaseScanViaAgentService(req.params.sessionId, req.user!.id));
}));
router.post('/scan-inventory', ...adminOnly, validateBody(scanInventorySchema), asyncHandler(scanInventory));
router.post('/recommend-reorder', ...adminOnly, validateBody(recommendReorderSchema), asyncHandler(recommendReorder));
router.get('/recommendations', ...adminOnly, asyncHandler(getRecommendations));
router.post('/recommendations/:id/create-purchase-request', ...adminOnly, asyncHandler(createPurchaseRequestFromRecommendation));
// AI02/03/04/11/12/24: read-only ledger and supplier-risk evidence.
// Never creates PR/PO, never interprets threshold as approved procurement policy.
router.get('/demand-risk/:ingredientId', ...adminOnly, asyncHandler(async (req, res) => {
    sendSuccess(res, 200, 'Read-only demand and expiry risk.', await readIngredientDemandRisk(req.params.ingredientId));
}));
router.get('/demand-analysis/:kind/:id', ...adminOnly, asyncHandler(async (req, res) => {
    const input = z.object({ kind: z.enum(['INGREDIENT', 'PRODUCT']),
        id: z.string().regex(/^[A-Za-z0-9_-]{1,120}$/) }).safeParse(req.params);
    if (!input.success) throw new HttpError(400, 'Loại kho hoặc mặt hàng không hợp lệ.');
    sendSuccess(res, 200, 'Dữ liệu phân tích nhu cầu chỉ đọc.', await readDemandAnalysis(input.data.kind, input.data.id));
}));
// Service-to-Backend READ endpoint. A service credential alone is NOT an
// ADMIN approval: recheck the supplied principal against the CURRENT database
// for ADMIN/active status and expose only a read-only projection.
router.get('/internal/demand-risk/:ingredientId', requireProposalService, asyncHandler(async (req, res) => {
    const parsed = z.strictObject({ actorId: z.string().trim().min(1).max(120) }).safeParse(req.query);
    if (!parsed.success) throw new HttpError(400, 'INVALID_AGENT_READ_PRINCIPAL');
    await readActor(req, parsed.data.actorId, req.params.ingredientId);
    sendSuccess(res, 200, 'Authorized service read-only demand evidence.',
        await readIngredientDemandRisk(req.params.ingredientId));
}));

// Independent service-to-Backend supplier catalog READ: the service token never
// establishes ADMIN authority. Verify the current database principal each time.
// The returned UNKNOWN supplier capacity must NEVER be promoted to CONFIRMED.
router.get('/internal/ingredients/:ingredientId/supplier-eligibility', requireProposalService,
    asyncHandler(async (req, res) => {
        const parsed = z.strictObject({ actorId: z.string().trim().min(1).max(120) }).safeParse(req.query);
        if (!parsed.success) throw new HttpError(400, 'INVALID_AGENT_READ_PRINCIPAL');
        await readActor(req, parsed.data.actorId, req.params.ingredientId);
        sendSuccess(res, 200, 'Current Backend supplier catalog; no availability attestation.',
            await readIngredientSupplierEligibility(req.params.ingredientId));
    }));

// AI18/19: Bridge the persisted Backend decision into a resumed, read-only
// Agent graph. The service token is never proof of ADMIN approval: an ACTIVE
// ADMIN principal is revalidated from current PostgreSQL, and the exact
// revision/hash must still match the Backend's own serializable snapshot.
// The response omits supplier terms, untrusted notes and email content.
const statusQuery = z.strictObject({
    actorId: z.string().trim().min(1).max(120),
    version: z.coerce.number().int().positive(),
    contentHash: z.string().regex(/^[0-9a-f]{64}$/)
});
router.get('/internal/purchase-proposals/:id/status', requireProposalService, asyncHandler(async (req, res) => {
    const parsed = statusQuery.safeParse(req.query);
    if (!parsed.success) throw new HttpError(400, 'INVALID_AGENT_APPROVAL_REFERENCE');
    sendSuccess(res, 200, 'Current persisted Backend proposal state; read-only.',
        await purchaseProposalService.readReviewStatus(req.params.id, parsed.data.actorId, {
            version: parsed.data.version, contentHash: parsed.data.contentHash
        }));
}));

export default router;
