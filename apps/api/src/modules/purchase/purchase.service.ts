import { PurchaseRequestStatus, Prisma } from '@cafe-project/database';
import { HttpError } from '../../common/http-error';

// sử lý yêu cầu nhập hàng 

const serializeAgentLogField = (value: unknown): string | null => {
    if (value === undefined || value === null) return null;
    if (typeof value === "string") return value;

    try {
        return JSON.stringify(value);
    } catch {
        return String(value);
    }
};

import { ACTIVE_PURCHASE_REQUEST_MESSAGE, purchaseRepository, type PurchaseRequestRecord } from './purchase.repository';
import { AI_LN_DUPLICATE_NEED, AI_LN_STALE_SOURCE,
    automaticNeedIdentity } from './purchase-need.guard';
import type { CreatePurchaseRequestInput, MarkPurchaseRequestPaidInput, PurchaseRequestFiltersInput, ReceivePurchaseRequestInput, RejectPurchaseRequestInput } from './purchase.validator';
import { scanCommittedBusinessEvent } from '../agent/agent.client';
import { getOptionalSettingValue } from '../system-setting/system-setting.service';
import { prisma } from '@cafe-project/database';
import { createHash, randomUUID } from 'node:crypto';
import { ingredientService } from '../ingredient/ingredient.service';
const totalForItem = (quantity: number, unitPrice: number | null): number => quantity * (unitPrice ?? 0);

/** Read-only transaction evidence. Current supplier terms never substitute for historical conversion. */
export async function getOpenPurchaseRequests(ingredientId: string) {
    const ingredient = await prisma.ingredient.findUnique({ where: { id: ingredientId },
        select: { id: true, name: true, baseUnit: true, rowVersion: true } });
    if (!ingredient) throw new HttpError(404, 'Ingredient not found.');
    const rows = await prisma.purchaseRequestItem.findMany({
        where: { ingredientId, request: { status: { in: ['PENDING', 'APPROVED', 'SENT'] } } },
        include: { request: { select: { id: true, status: true, createdAt: true, updatedAt: true,
            supplierId: true, agentProposal: { select: { snapshot: true, version: true, contentHash: true } } } },
            purchaseOrderItems: { include: { purchaseOrder: { select: { id: true, status: true,
                confirmedAt: true, updatedAt: true } } } } },
        orderBy: { id: 'asc' }, take: 101
    });
    const issues: string[] = [];
    if (rows.length > 100) issues.push('REQUEST_LIMIT_EXCEEDED');
    const items = rows.slice(0, 100).map(row => {
        const snapshot = row.request.agentProposal?.snapshot;
        const prior = snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot)
            ? snapshot as Record<string, unknown> : null;
        const orders = row.purchaseOrderItems.filter(po =>
            !['CANCELLED', 'REJECTED', 'COMPLETED'].includes(po.purchaseOrder.status));
        const snapshotFactor = typeof prior?.unitsPerPack === 'string' || typeof prior?.unitsPerPack === 'number'
            ? String(prior.unitsPerPack) : '';
        const factorFromSnapshot = prior?.ingredientId === ingredientId &&
            prior.baseUnit === ingredient.baseUnit && prior.quantity === row.quantity &&
            prior.supplierId === row.request.supplierId &&
            typeof prior.unit === 'string' && /^\d{1,16}(\.\d{1,6})?$/.test(snapshotFactor) &&
            new Prisma.Decimal(snapshotFactor).gt(0)
            ? new Prisma.Decimal(snapshotFactor) : null;
        const factorFromOrder = orders.length && orders.every(po =>
            po.unit === orders[0]!.unit && po.conversionToBase.eq(orders[0]!.conversionToBase)) &&
            orders.reduce((sum, po) => sum + po.quantityOrdered, 0) === row.quantity
            ? orders[0]!.conversionToBase : null;
        const factor = factorFromSnapshot ?? factorFromOrder;
        const itemIssues: string[] = [];
        if (!factor || factor.lte(0) || (factorFromSnapshot && factorFromOrder && !factorFromSnapshot.eq(factorFromOrder)))
            itemIssues.push('HISTORICAL_CONVERSION_UNVERIFIED');
        if (prior?.planningPolicy !== 'INGREDIENT_TARGET_STOCK_V1') itemIssues.push('PURCHASING_PURPOSE_UNVERIFIED');
        if (row.quantityReceived < 0 || row.quantityReceived > row.quantity) itemIssues.push('RECEIPT_CONFLICT');
        if (orders.length && orders.some(po => !po.purchaseOrder.confirmedAt)) itemIssues.push('DELIVERY_TIMING_UNVERIFIED');
        const ordered = new Prisma.Decimal(row.quantity);
        const received = new Prisma.Decimal(row.quantityReceived);
        const outstanding = factor ? Prisma.Decimal.max(ordered.sub(received), 0).mul(factor) : null;
        if (factor && orders.length) {
            const orderOutstanding = orders.reduce((sum, po) => sum.add(
                Prisma.Decimal.max(new Prisma.Decimal(po.quantityOrdered - po.quantityReceived), 0)
                    .mul(po.conversionToBase)), new Prisma.Decimal(0));
            if (!outstanding!.eq(orderOutstanding)) itemIssues.push('PR_PO_OUTSTANDING_CONFLICT');
        }
        issues.push(...itemIssues.map(code => `${row.id}:${code}`));
        return { requestId: row.request.id, requestItemId: row.id, status: row.request.status,
            supplierId: row.request.supplierId, purchaseUnit: typeof prior?.unit === 'string' ? prior.unit : orders[0]?.unit ?? null,
            conversionToBase: factor?.toString() ?? null, originalQuantity: row.quantity,
            receivedQuantity: row.quantityReceived, outstandingBase: outstanding?.toString() ?? null,
            purpose: typeof prior?.planningPolicy === 'string' ? prior.planningPolicy : null,
            proposalVersion: row.request.agentProposal?.version ?? null,
            contentHash: row.request.agentProposal?.contentHash ?? null,
            purchaseOrderIds: orders.map(po => po.purchaseOrder.id),
            requestUpdatedAt: row.request.updatedAt.toISOString(), issues: itemIssues };
    });
    return { ingredientId, ingredientName: ingredient.name, baseUnit: ingredient.baseUnit,
        ingredientVersion: ingredient.rowVersion, capturedAt: new Date().toISOString(),
        items, evidenceComplete: issues.length === 0, issues };
}

export async function reconcilePurchaseDemand(ingredientId: string) {
    const open = await getOpenPurchaseRequests(ingredientId);
    const issues = [...open.issues];
    let plan: Awaited<ReturnType<typeof ingredientService.calculateReorderQuantity>> | null = null;
    try { plan = await ingredientService.calculateReorderQuantity({ ingredientId }); }
    catch { issues.push('CURRENT_PLANNING_UNVERIFIED'); }
    const current = await prisma.ingredient.findUnique({ where: { id: ingredientId }, select: { rowVersion: true } });
    if (!current || current.rowVersion !== open.ingredientVersion ||
        (plan && plan.ingredientVersion !== current.rowVersion)) issues.push('STALE_INVENTORY');
    const outstanding = open.items.reduce((sum, item) => sum.add(item.outstandingBase ?? 0), new Prisma.Decimal(0));
    const demand = plan ? Prisma.Decimal.max(new Prisma.Decimal(plan.targetStock).sub(plan.usableStock), 0) : null;
    const delta = issues.length || !demand ? null : demand.sub(outstanding);
    const decision = delta === null ? 'ADMIN_REVIEW' : delta.gt(0) ? 'INCREASE' : delta.lt(0) ? 'DECREASE' : 'KEEP';
    return { ingredientId, ingredientName: open.ingredientName, baseUnit: open.baseUnit,
        usableStock: plan?.usableStock ?? null, targetStock: plan?.targetStock ?? null,
        grossDemandBase: demand?.toString() ?? null, outstandingBase: open.evidenceComplete ? outstanding.toString() : null,
        deltaBase: delta?.toString() ?? null, decision, reasons: issues,
        purchaseRequestIds: [...new Set(open.items.map(item => item.requestId))],
        purchaseOrderIds: [...new Set(open.items.flatMap(item => item.purchaseOrderIds))],
        ingredientVersion: open.ingredientVersion, capturedAt: new Date().toISOString(),
        evidenceComplete: issues.length === 0, requiresHumanReview: true };
}

type PurchaseEmailItem = Omit<PurchaseRequestRecord['items'][number], 'ingredient'> & {
    ingredient?: PurchaseRequestRecord['items'][number]['ingredient'];
};
type PurchaseEmailRequest = Pick<PurchaseRequestRecord, 'emailContent' | 'notes' | 'aiGenerated' | 'requestNumber' | 'status' | 'emailSentAt' | 'lastEmailError'> & {
    supplier: (Omit<NonNullable<PurchaseRequestRecord['supplier']>, 'ingredients'> & {
        ingredients?: NonNullable<PurchaseRequestRecord['supplier']>['ingredients'];
    }) | null;
    items: PurchaseEmailItem[];
};

const getItemDisplayName = (item: PurchaseEmailItem): string => {
    return item.product?.name ?? item.ingredient?.name ?? 'Mặt hàng';
};

const getItemDisplaySku = (item: PurchaseEmailItem): string => {
    return item.product?.sku ?? item.ingredient?.sku ?? '';
};

const getItemDisplayUnit = (item: PurchaseEmailItem): string => {
    return item.inventory?.unit ?? item.ingredient?.baseUnit ?? 'đơn vị';
};

const purchaseConversionForItem = (request: PurchaseEmailRequest, item: PurchaseEmailItem) => {
    if (item.ingredientId && item.ingredient) {
        const supIng = request.supplier?.ingredients?.find((mapping) => mapping.ingredientId === item.ingredientId);
        const conversionQuantity = supIng ? Number(supIng.conversionQuantity) : null;
        const purchaseUnit = supIng?.purchaseUnit ?? null;
        const conversionTargetUnit = supIng?.conversionTargetUnit ?? item.ingredient.baseUnit;
        const baseUnit = item.ingredient.baseUnit;

        if (!purchaseUnit || !conversionQuantity) {
            return {
                purchaseQuantity: null,
                purchaseUnit,
                conversionQuantity,
                conversionTargetUnit,
                convertedQuantity: item.quantity,
                inventoryUnit: baseUnit,
                conversionMissing: true
            };
        }

        return {
            purchaseQuantity: item.quantity,
            purchaseUnit,
            conversionQuantity,
            conversionTargetUnit,
            convertedQuantity: Math.ceil(item.quantity * conversionQuantity),
            inventoryUnit: baseUnit,
            conversionMissing: false
        };
    }

    const supplierProduct = request.supplier?.products.find((mapping) => mapping.productId === item.productId);
    const conversionQuantity = supplierProduct?.conversionQuantity ?? null;
    const purchaseUnit = supplierProduct?.purchaseUnit ?? null;
    const conversionTargetUnit = supplierProduct?.conversionTargetUnit ?? null;
    const invUnit = item.inventory?.unit ?? 'đơn vị';

    if (!purchaseUnit || !conversionQuantity || !conversionTargetUnit || conversionTargetUnit !== invUnit) {
        return {
            purchaseQuantity: null,
            purchaseUnit,
            conversionQuantity,
            conversionTargetUnit,
            convertedQuantity: item.quantity,
            inventoryUnit: invUnit,
            conversionMissing: true
        };
    }

    const purchaseQuantity = Math.ceil(item.quantity / conversionQuantity);

    return {
        purchaseQuantity,
        purchaseUnit,
        conversionQuantity,
        conversionTargetUnit,
        convertedQuantity: Math.ceil(purchaseQuantity * conversionQuantity),
        inventoryUnit: invUnit,
        conversionMissing: false
    };
};

const emailStatusForRequest = (request: Pick<PurchaseEmailRequest, 'status' | 'emailSentAt' | 'lastEmailError'>): string => {
    if (request.status === PurchaseRequestStatus.SENT || request.emailSentAt) return 'Đã gửi';
    if (request.lastEmailError) return 'Gửi lỗi';
    return 'Chưa gửi';
};

const formatQuantity = (quantity: number, unit?: string | null): string => `${quantity}${unit ? ` ${unit}` : ''}`;
const unsafeSupplierEmailTextPatterns = [
    'ndfs',
    'San pham',
    'He thong',
    'de xuat',
    'nguong',
    'thap hon',
    'khong',
    'chu ky nhap hang',
    'reorderPlanningPeriod',
    'Tồn kho hiện tại',
    'Ngưỡng tối thiểu',
    'Dưới ngưỡng',
    'dưới ngưỡng',
    'AI Agent ghi nhận',
    'Hệ thống Cafe AI ghi nhận',
    'Hệ thống đề xuất vì tồn kho',
    'Sản phẩm hiện còn',
    'thấp hơn hoặc bằng ngưỡng',
    'tồn kho',
    'ngưỡng'
];

const isSupplierEmailContentUsable = (value?: string | null): value is string => {
    if (!value?.trim()) return false;
    return !unsafeSupplierEmailTextPatterns.some((pattern) => value.includes(pattern));
};

const buildSupplierEmailItemLine = (request: PurchaseEmailRequest, item: PurchaseEmailItem): string => {
    const conversion = purchaseConversionForItem(request, item);
    const productName = getItemDisplayName(item);
    const inventoryUnit = conversion.inventoryUnit || getItemDisplayUnit(item) || '';

    if (!conversion.conversionMissing && conversion.purchaseQuantity && conversion.purchaseUnit && conversion.conversionQuantity && conversion.conversionTargetUnit) {
        return [
            `- ${productName}: ${conversion.purchaseQuantity} ${conversion.purchaseUnit} = ${conversion.convertedQuantity} ${inventoryUnit}`,
            `  Quy cách: 1 ${conversion.purchaseUnit} = ${conversion.conversionQuantity} ${conversion.conversionTargetUnit}`
        ].join('\n');
    }

    return `- ${productName}: ${formatQuantity(item.quantity, inventoryUnit)}`;
};

const buildSupplierEmailSubject = async (request: PurchaseEmailRequest): Promise<string> => {
    if (request.items.length === 1) {
        const item = request.items[0]!;
        const conversion = purchaseConversionForItem(request, item);
        const inventoryUnit = conversion.inventoryUnit || getItemDisplayUnit(item) || '';
        const quantityDisplay =
            !conversion.conversionMissing && conversion.purchaseQuantity && conversion.purchaseUnit && inventoryUnit
                ? `${conversion.purchaseQuantity} ${conversion.purchaseUnit} = ${conversion.convertedQuantity} ${inventoryUnit}`
                : formatQuantity(item.quantity, inventoryUnit);

        return `Yêu cầu báo giá/đặt hàng ${getItemDisplayName(item)} - ${quantityDisplay}`;
    }

    const storeName = await getOptionalSettingValue('store.name') || 'Cafe Admin';
    return `Yêu cầu báo giá/đặt hàng sản phẩm cho ${storeName}`;
};

export const buildPurchaseRequestAgentExplanation = (request: PurchaseRequestRecord): string => {
    if (
        request.aiGenerated &&
        request.notes?.trim() &&
        (request.notes.includes('chu ky nhap hang') || request.items.some((item) => Boolean(item.ingredientId)))
    ) {
        return request.notes;
    }

    const explanations = request.items.map((item) => {
        const conversion = purchaseConversionForItem(request, item);
        const productName = getItemDisplayName(item);
        const itemLabel = item.ingredientId ? 'Nguyên liệu' : 'Sản phẩm';
        const inventoryUnit = conversion.inventoryUnit || getItemDisplayUnit(item) || '';
        const currentQty = item.inventory ? item.inventory.quantity : Number(item.ingredient?.quantity ?? 0);
        const currentThreshold = item.inventory ? item.inventory.minThreshold : Number(item.ingredient?.minThreshold ?? 0);
        const stockText = formatQuantity(currentQty, inventoryUnit);
        const thresholdText = formatQuantity(currentThreshold, inventoryUnit);

        if (!conversion.conversionMissing && conversion.purchaseQuantity && conversion.purchaseUnit && conversion.conversionQuantity && conversion.conversionTargetUnit) {
            const neededQuantity = item.ingredientId ? (conversion.convertedQuantity ?? item.quantity) : item.quantity;
            const neededText = formatQuantity(neededQuantity, inventoryUnit);
            const conversionText = `1 ${conversion.purchaseUnit} = ${conversion.conversionQuantity} ${conversion.conversionTargetUnit}`;
            const purchaseText = `${conversion.purchaseQuantity} ${conversion.purchaseUnit} = ${conversion.convertedQuantity} ${inventoryUnit}`;

            return `${itemLabel} ${productName} hiện còn ${stockText}, thấp hơn hoặc bằng ngưỡng tối thiểu ${thresholdText}.

Nhu cầu bổ sung tối thiểu là ${neededText}. Theo quy cách nhập hàng của nhà cung cấp: ${conversionText}.

Vì vậy hệ thống làm tròn theo quy cách nhập hàng và đề xuất nhập ${purchaseText} để đảm bảo đủ hàng và đúng quy cách nhập.`;
        }

        return `${itemLabel} ${productName} hiện còn ${stockText}, thấp hơn hoặc bằng ngưỡng tối thiểu ${thresholdText}.

Hệ thống đề xuất nhập thêm ${formatQuantity(item.quantity, inventoryUnit)} để đưa tồn kho về mức an toàn.

${itemLabel} này chưa có quy cách nhập hàng theo nhà cung cấp, nên số lượng đề xuất đang được hiển thị theo đơn vị tồn kho.`;
    });

    return explanations.join('\n\n');
};

export const buildPurchaseRequestEmailDraft = async (request: PurchaseEmailRequest) => {
    const supplierName = request.supplier?.name || 'nhà cung cấp chưa xác định';
    const subject = await buildSupplierEmailSubject(request);
    const itemsList = request.items.map((item) => buildSupplierEmailItemLine(request, item)).join('\n');

    const storeName = await getOptionalSettingValue('store.name') || 'Cafe Admin';
    const storeEmail = await getOptionalSettingValue('store.email');
    const storePhone = await getOptionalSettingValue('store.phone');
    
    let contactInfo = '';
    if (storeEmail || storePhone) {
        contactInfo = `\n\nThông tin liên hệ:\n`;
        if (storeEmail) contactInfo += `- Email: ${storeEmail}\n`;
        if (storePhone) contactInfo += `- SĐT: ${storePhone}`;
    }

    const generatedBody = `Kính gửi ${supplierName},

${storeName} đang có nhu cầu đặt hàng/báo giá cho các sản phẩm sau:

${itemsList}

Vui lòng hỗ trợ xác nhận:
- Khả năng cung ứng
- Đơn giá hiện tại
- Thời gian giao hàng dự kiến
- Điều kiện thanh toán nếu có

Nếu có thay đổi về quy cách đóng gói, số lượng tối thiểu hoặc thời gian giao hàng, vui lòng phản hồi lại để chúng tôi xác nhận trước khi đặt hàng chính thức.

Trân trọng,
${storeName}${contactInfo}`;

    return {
        to: request.supplier?.email || '',
        subject,
        body: isSupplierEmailContentUsable(request.emailContent) ? request.emailContent.trim() : generatedBody.trim(),
        status: emailStatusForRequest(request)
    };
};

const toDto = async (request: PurchaseRequestRecord) => ({
    id: request.id,
    requestNumber: request.requestNumber,
    status: request.status,
    supplierId: request.supplierId,
    supplier: request.supplier,
    notes: request.notes,
    aiGenerated: request.aiGenerated,
    agentExplanation: buildPurchaseRequestAgentExplanation(request),
    displayReasoning: buildPurchaseRequestAgentExplanation(request),
    totalAmount: Number(request.totalAmount),
    requester: request.requester,
    approver: request.approver,
    approvedAt: request.approvedAt,
    emailSentAt: request.emailSentAt,
    emailContent: request.emailContent,
    retryCount: request.retryCount,
    lastEmailError: request.lastEmailError,
    receivedAt: request.receivedAt,
    paymentStatus: request.paymentStatus,
    paidAt: request.paidAt,
    paymentNote: request.paymentNote,
    receivedAmount: Number(request.receivedAmount),
    amountPaid: Number(request.amountPaid),
    emailDraft: await buildPurchaseRequestEmailDraft(request),
    receipts: request.receipts ?? [],
    items: request.items.map((item) => {
        const conversion = purchaseConversionForItem(request, item);

        return {
            id: item.id,
            inventoryId: item.inventoryId,
            ingredientId: item.ingredientId,
            productId: item.productId,
            productName: getItemDisplayName(item),
            productSku: getItemDisplaySku(item),
            categoryName: item.inventory?.product?.category?.name ?? item.ingredient?.category?.name ?? '',
            quantity: item.quantity,
            quantityReceived: item.quantityReceived,
            unitPrice: item.unitPrice ? Number(item.unitPrice) : 0,
            subtotal: totalForItem(item.quantity, item.unitPrice ? Number(item.unitPrice) : 0),
            notes: item.notes,
            productPendingDelete: Boolean(item.product?.pendingDeleteUntil || item.ingredient?.deletedAt),
            ...conversion
        };
    }),
    createdAt: request.createdAt,
    updatedAt: request.updatedAt
});

const ensureRequest = async (id: string): Promise<PurchaseRequestRecord> => {
    const request = await purchaseRepository.findById(id);
    if (!request) throw new HttpError(404, 'Purchase request not found.');
    return request;
};

const ensureNotCompleted = (request: PurchaseRequestRecord): void => {
    if (request.status === PurchaseRequestStatus.COMPLETED) throw new HttpError(400, 'Completed request cannot be modified.');
};

const ensureStatus = (request: PurchaseRequestRecord, expected: PurchaseRequestStatus, message: string): void => {
    ensureNotCompleted(request);
    if (request.status !== expected) throw new HttpError(400, message);
};

const requestNumber = (): string => `PR-${randomUUID()}`;
const demandHash = (input: CreatePurchaseRequestInput): string => createHash('sha256')
    .update(JSON.stringify({ supplierId: input.supplierId, notes: input.notes ?? null,
        items: input.items.map(i => ({ ingredientId: i.ingredientId, inventoryId: i.inventoryId,
            quantity: i.quantity, unitPrice: i.unitPrice ?? null, notes: i.notes ?? null })) }))
    .digest('hex');

export const purchaseService = {
    async list(filters: PurchaseRequestFiltersInput) {
        const requests = await purchaseRepository.findMany(filters);
        return Promise.all(requests.map(toDto));
    },

    async get(id: string) {
        return await toDto(await ensureRequest(id));
    },

    async create(input: CreatePurchaseRequestInput, userId: string) {
        if (input.demandSourceKey) {
            const previous = await prisma.purchaseRequest.findUnique({ where: { demandSourceKey: input.demandSourceKey } });
            if (previous) {
                if (previous.requestedBy !== userId || previous.demandHash !== demandHash(input))
                    throw new HttpError(409, 'Nguồn nhu cầu đã được dùng cho nội dung khác.');
                return await toDto(await ensureRequest(previous.id));
            }
        }
        if (!(await purchaseRepository.supplierExists(input.supplierId))) throw new HttpError(404, 'Không thể tạo yêu cầu nhập hàng với nhà cung cấp đang ngưng hoạt động hoặc không tồn tại.');
        for (const item of input.items) {
            if (item.inventoryId && (await purchaseRepository.hasActiveRequestForInventory(item.inventoryId))) {
                throw new HttpError(400, ACTIVE_PURCHASE_REQUEST_MESSAGE);
            }
            if (!input.demandSourceKey && item.ingredientId &&
                (await purchaseRepository.hasActiveRequestForIngredient(item.ingredientId))) {
                throw new HttpError(400, ACTIVE_PURCHASE_REQUEST_MESSAGE);
            }
        }
        try {
            return await toDto(await purchaseRepository.create(input, userId, requestNumber()));
        } catch (error) {
            // The rejected INSERT transaction rolls back. Persist its result
            // separately so the losing Agent run is auditable as a *denial*,
            // not accidentally shown as another successful PurchaseRequest.
            if (error instanceof HttpError &&
                (error.code === AI_LN_DUPLICATE_NEED || error.code === AI_LN_STALE_SOURCE)) {
                await prisma.agentLog.create({ data: {
                    action: 'AI_LN_AUTOMATIC_SHORTAGE_PR_HELD',
                    result: 'SKIPPED', fallback_used: false, createdBy: userId,
                    reference_type: 'VerifiedAutomaticPurchasingNeed',
                    reference_id: automaticNeedIdentity(
                        input.items.find(item => item.ingredientId)?.ingredientId ?? 'UNVERIFIED'
                    ),
                    input: serializeAgentLogField({
                        sourceKeySha256: input.demandSourceKey
                            ? createHash('sha256').update(input.demandSourceKey).digest('hex') : null,
                        actorId: userId, ingredientIds: input.items.map(item => item.ingredientId)
                    }),
                    output: serializeAgentLogField({ code: error.code,
                        nextAction: 'BACKEND_REVALIDATION_OR_ADMIN_REVIEW',
                        purchaseRequestCreated: false }),
                    reasoning: 'Verified current Backend shortage identity under PostgreSQL ingredient lock; duplicate or stale source held.'
                } });
            }
            if (error instanceof HttpError) throw error;
            throw new HttpError(400, error instanceof Error ? error.message : 'Unable to create purchase request.');
        }
    },

    async approve(id: string, userId: string) {
        const request = await ensureRequest(id);
        if (request.status === PurchaseRequestStatus.APPROVED && request.approvedBy === userId)
            return toDto(request);
        ensureStatus(request, PurchaseRequestStatus.PENDING, 'Only pending requests can be approved.');
        if (await prisma.purchaseDemandAggregationMember.findUnique({ where: { purchaseRequestId: id } }))
            throw new HttpError(409, 'BLOCKED_POLICY: yêu cầu thuộc nhóm tổng hợp chờ chính sách, chưa thể duyệt đặt riêng.');

        const isPendingDelete = request.items.some(item => item.product?.pendingDeleteUntil || item.ingredient?.deletedAt);
        if (isPendingDelete) {
            await prisma.agentLog.create({
                data: {
                    action: 'APPROVE_PURCHASE_REQUEST_BLOCKED',
                    result: 'SKIPPED',
                    reasoning: 'Không thể duyệt yêu cầu vì sản phẩm đang chờ xoá.',
                    reference_type: 'PurchaseRequest',
                    reference_id: id,
                    input: serializeAgentLogField({ purchaseRequestId: id }),
                    output: serializeAgentLogField({ 
                        reason: 'PRODUCT_PENDING_DELETE', 
                        message: 'Không thể duyệt yêu cầu vì sản phẩm đang chờ xoá.' 
                    }),
                    fallback_used: false
                }
            });
            throw new HttpError(400, 'Không thể duyệt yêu cầu vì sản phẩm đang chờ xoá.');
        }

        if (!request.supplier) throw new HttpError(409, 'Yêu cầu chưa có nhà cung cấp; cần chọn nhà cung cấp trước khi duyệt.');
        if (request.supplier.status === 'INACTIVE') {
            await prisma.agentLog.create({
                data: {
                    action: 'APPROVE_PURCHASE_REQUEST_BLOCKED',
                    result: 'SKIPPED',
                    reasoning: 'Không thể duyệt yêu cầu vì nhà cung cấp đang bị tắt.',
                    reference_type: 'PurchaseRequest',
                    reference_id: id,
                    input: serializeAgentLogField({ purchaseRequestId: id }),
                    output: serializeAgentLogField({ 
                        reason: 'PURCHASE_REQUEST_SUPPLIER_INACTIVE', 
                        message: 'Không thể duyệt yêu cầu vì nhà cung cấp đang bị tắt.' 
                    }),
                    fallback_used: false
                }
            });
            throw new HttpError(400, 'Không thể duyệt yêu cầu vì nhà cung cấp đang bị tắt.');
        }

        const updated = await prisma.purchaseRequest.updateMany({
            where: { id, status: PurchaseRequestStatus.PENDING }, data: {
                status: PurchaseRequestStatus.APPROVED, approvedBy: userId, approvedAt: new Date()
            }
        });
        if (updated.count !== 1) {
            const latest = await ensureRequest(id);
            if (latest.status === PurchaseRequestStatus.APPROVED && latest.approvedBy === userId) return toDto(latest);
            throw new HttpError(409, 'Yêu cầu đã được xử lý bởi giao dịch khác.');
        }
        return toDto(await ensureRequest(id));
    },

    async reject(id: string, input: RejectPurchaseRequestInput, actorId: string) {
        const request = await ensureRequest(id);
        if (request.status !== PurchaseRequestStatus.PENDING) throw new HttpError(409, 'Chỉ có thể từ chối yêu cầu đang chờ duyệt.');

        const isPendingDelete = request.items.some(item => item.product?.pendingDeleteUntil || item.ingredient?.deletedAt);
        if (isPendingDelete) {
            await prisma.agentLog.create({
                data: {
                    action: 'CANCEL_PURCHASE_REQUEST',
                    result: 'SUCCESS',
                    reasoning: 'Huỷ yêu cầu do sản phẩm đang chờ xoá.',
                    reference_type: 'PurchaseRequest',
                    reference_id: id,
                    input: serializeAgentLogField({ purchaseRequestId: id }),
                    output: serializeAgentLogField({ 
                        reason: 'PRODUCT_PENDING_DELETE', 
                        message: 'Huỷ/Từ chối yêu cầu thành công.' 
                    }),
                    fallback_used: false
                }
            });
        }

        const result = await prisma.purchaseRequest.updateMany({ where: { id, status: PurchaseRequestStatus.PENDING },
            data: { status: PurchaseRequestStatus.REJECTED, rejectedById: actorId,
                rejectionReason: input.reason, rejectedAt: new Date() } });
        if (result.count !== 1) throw new HttpError(409, 'Yêu cầu đã được xử lý đồng thời.');
        return toDto(await ensureRequest(id));
    },

    async markSent(id: string) {
        const request = await ensureRequest(id);
        // Legacy shortcut may not fabricate delivery evidence. Only the SMTP
        // adapter can write emailSentAt after a confirmed provider submission.
        if (request.status !== PurchaseRequestStatus.SENT || !request.emailSentAt)
            throw new HttpError(409, 'Không thể đánh dấu đã gửi khi chưa có bằng chứng từ dịch vụ email; sử dụng quy trình PO.');
        return toDto(request);
    },

    async receive(id: string, input: ReceivePurchaseRequestInput, userId: string) {
        const request = await ensureRequest(id);
        if (input.idempotencyKey) {
            const existingReceipt = await prisma.goodsReceipt.findUnique({
                where: { idempotencyKey: input.idempotencyKey }
            });
            if (existingReceipt) {
                const h = createHash('sha256').update(JSON.stringify({
                    purchaseOrderId: input.purchaseOrderId ?? null,
                    supplierInvoiceNo: input.supplierInvoiceNo ?? null, note: input.note ?? null,
                    items: input.items
                })).digest('hex');
                if (existingReceipt.purchaseRequestId !== id || existingReceipt.receivedBy !== userId ||
                    existingReceipt.requestHash !== h)
                    throw new HttpError(409, 'Mã nhận hàng đã được dùng với nội dung khác.');
                return { purchaseRequest: await toDto(request), isStockSafe: true, replayed: true };
            }
        }

        if ((request.status as PurchaseRequestStatus) === PurchaseRequestStatus.RECEIVED || (request.status as PurchaseRequestStatus) === PurchaseRequestStatus.COMPLETED) {
            throw new HttpError(400, 'Yêu cầu nhập hàng này đã được nhận hàng trước đó.');
        }

        const isPendingDelete = request.items.some(item => item.product?.pendingDeleteUntil || item.ingredient?.deletedAt);
        if (isPendingDelete) {
            await prisma.agentLog.create({
                data: {
                    action: 'RECEIVE_PURCHASE_REQUEST_BLOCKED',
                    result: 'SKIPPED',
                    reasoning: 'Không thể nhận hàng vì sản phẩm đang chờ xoá.',
                    reference_type: 'PurchaseRequest',
                    reference_id: id,
                    input: serializeAgentLogField({ purchaseRequestId: id }),
                    output: serializeAgentLogField({ 
                        reason: 'PRODUCT_PENDING_DELETE', 
                        message: 'Không thể nhận hàng vì sản phẩm đang chờ xoá. Vui lòng khôi phục sản phẩm trước khi nhận hàng.' 
                    }),
                    fallback_used: false
                }
            });
            throw new HttpError(400, 'Không thể nhận hàng vì sản phẩm đang chờ xoá. Vui lòng khôi phục sản phẩm trước khi nhận hàng.');
        }

        if (request.status !== PurchaseRequestStatus.SENT && !request.emailSentAt) {
            throw new HttpError(400, 'Chỉ có thể nhận hàng sau khi đã gửi email đặt hàng cho nhà cung cấp.');
        }
        try {
            const received = await purchaseRepository.receive(request, input, userId);

            let isStockSafe = true;
            for (const item of received.items) {
                if (item.productId) {
                    const inventory = await prisma.inventory.findUnique({ where: { productId: item.productId } });
                    const minThreshold = inventory?.minThreshold || 0;
                    if (inventory && inventory.quantity <= minThreshold) {
                        isStockSafe = false;
                        break;
                    }
                } else if (item.ingredientId) {
                    const ing = await prisma.ingredient.findUnique({ where: { id: item.ingredientId } });
                    if (ing && Number(ing.quantity) <= Number(ing.minThreshold)) {
                        isStockSafe = false;
                        break;
                    }
                }
            }

            const isPartial = received.status !== PurchaseRequestStatus.RECEIVED && received.status !== PurchaseRequestStatus.COMPLETED;
            
            const productNames = received.items.map(getItemDisplayName).join(', ');
            await prisma.agentLog.create({
                data: {
                    action: 'RECEIVE_PURCHASE_REQUEST',
                    result: 'SUCCESS',
                    reasoning: `Đã nhận hàng. Tồn kho sản phẩm ${productNames} đã được cộng.`,
                    reference_type: 'PurchaseRequest',
                    reference_id: id,
                    creator: userId ? { connect: { id: userId } } : undefined,
                    input: serializeAgentLogField({ items: input.items, note: input.note }),
                    output: serializeAgentLogField({
                        isPartial,
                        notification: {
                            title: isPartial ? "Đã nhận một phần" : "Đã nhận hàng",
                            description: `Bạn đã nhận ${isPartial ? 'một phần' : 'đủ'} số lượng hàng cho yêu cầu nhập hàng ${received.requestNumber}.`,
                            actionLabel: "Xem yêu cầu",
                            actionUrl: `/admin/purchase-requests/${id}`
                        }
                    }),
                    fallback_used: false
                }
            });

            if ('receiptId' in received && typeof received.receiptId === 'string') {
                scanCommittedBusinessEvent('PURCHASE_RECEIVED', received.receiptId, userId).catch((error) => {
                    console.error('[AI_AGENT] Failed to scan inventory after purchase receive', error);
                });
            }
            return { purchaseRequest: await toDto(received), isStockSafe };
        } catch (error) {
            if (error instanceof HttpError) throw error;
            throw new HttpError(400, error instanceof Error ? error.message : 'Unable to receive purchase request.');
        }
    },

    async markPaid(id: string, input: MarkPurchaseRequestPaidInput) {
        const request = await ensureRequest(id);
        if (request.status !== PurchaseRequestStatus.RECEIVED && request.status !== PurchaseRequestStatus.COMPLETED) {
            throw new HttpError(400, 'Chỉ có thể thanh toán sau khi đã nhận hàng.');
        }

        return await toDto(await purchaseRepository.updateStatus(id, {
            paymentStatus: 'PAID',
            paidAt: new Date(),
            paymentNote: input.paymentNote?.trim() || null,
            amountPaid: request.receivedAmount
        }));
    },

    async complete(id: string) {
        const request = await ensureRequest(id);
        ensureStatus(request, PurchaseRequestStatus.RECEIVED, 'Cannot complete before request is received.');
        return await toDto(await purchaseRepository.updateStatus(id, { status: PurchaseRequestStatus.COMPLETED }));
    },

    async delete(id: string) {
        const request = await ensureRequest(id);
        ensureNotCompleted(request);
        return await toDto(await purchaseRepository.delete(id));
    }
};
