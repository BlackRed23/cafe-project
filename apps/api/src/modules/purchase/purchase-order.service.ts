import { createHash, randomUUID } from 'node:crypto';
import { Prisma, prisma } from '@cafe-project/database';
import { HttpError } from '../../common/http-error';
import { isIngredientBatchUsable } from '../../common/ingredient-batch-availability';
import { getUnitConversionFactor, isKnownUnit, normalizeUnitString } from '../../common/unit-conversion';
import { purchaseService } from './purchase.service';
import { emailService } from '../email/email.service';
import nodemailer from 'nodemailer';
import type {
    PoCreateInput, PoDispatchInput, PoEmailSendInput, PoEmailRecipientInput, PoDecisionInput, PoCancelInput,
    PoSelectSupplierInput, PoReceiptInput, PoDiscrepancyInput, PoReturnInput, PoInvoiceInput,
    PurchasingHoldInput, PurchasingAssignInput, PoOverdeliveryAmendmentInput,
    PoShelfLifeRuleInput, PoCancelResolutionInput, PurchasingAggregationInput, PoConsolidateInput
} from './purchase-order.validator';

type DB = Prisma.TransactionClient;
type Actor = { id: string; role: string };
const zero = new Prisma.Decimal(0);
const hash = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
const onlyAdmin = (actor: Actor) => {
    if (actor.role !== 'ADMIN') throw new HttpError(403, 'Chỉ ADMIN được quyết định mua hàng.');
};
const lockRequest = async (tx: DB, id: string) => {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "PurchaseRequest" WHERE "id"=${id} FOR UPDATE`;
    if (rows.length !== 1) throw new HttpError(404, 'Không tìm thấy yêu cầu nhập hàng.');
};
const lockOrder = async (tx: DB, id: string) => {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "PurchaseOrder" WHERE "id"=${id} FOR UPDATE`;
    if (rows.length !== 1) throw new HttpError(404, 'Không tìm thấy PO.');
};
const include = { items: { include: { requestItem: { select: {
    productId: true, inventoryId: true,
    product: { select: { name: true, sku: true } },
    inventory: { select: { unit: true, product: { select: { name: true, sku: true } } } },
    ingredient: { select: { name: true, sku: true, baseUnit: true, expiryClassification: true, expiryClassificationRequired: true } }
} } } }, events: { orderBy: { createdAt: 'asc' as const } },
    supplier: { select: { id: true, name: true, email: true, status: true, deletedAt: true, updatedAt: true } },
    receipts: { orderBy: { receivedAt: 'asc' as const } },
    discrepancies: { orderBy: { createdAt: 'asc' as const } },
    supplierReturns: { orderBy: { createdAt: 'asc' as const } },
    invoices: { orderBy: { createdAt: 'asc' as const } },
    dispatchAttempts: { orderBy: { attemptNumber: 'asc' as const } },
    supplierEvidence: { orderBy: { recordedAt: 'asc' as const } },
    overdeliveryAmendments: { orderBy: { createdAt: 'asc' as const } } } as const;
const detail = async (tx: DB, id: string) =>
    tx.purchaseOrder.findUniqueOrThrow({ where: { id }, include });
type OrderDetail = Awaited<ReturnType<typeof detail>>;
const emailEnabled = () => process.env.PURCHASE_ORDER_SMTP_ENABLED === 'YES';
const emailAddress = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;
const isExampleEmail = (address: string) => {
    const domain = address.split('@').pop()?.toLowerCase() ?? '';
    return /(?:^|\.)(?:invalid|test|example|localhost)$/.test(domain) ||
        /(?:^|\.)example\.(?:com|net|org)$/.test(domain);
};
const formatOrderMoney = (value: Prisma.Decimal, currency: string) => {
    const [whole, fraction] = value.toFixed(2).split('.');
    const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    const decimals = fraction.replace(/0+$/, '');
    return grouped + (decimals ? ',' + decimals : '') + (currency === 'VND' ? ' đ' : ' ' + currency);
};
// Existing immutable order events are sufficient to persist email drafts.
// A monotonically increasing version is assigned under the PO lock so that
// simultaneous edits never select a draft by an ambiguous timestamp.
const latestEmailDraft = (po: OrderDetail) => {
    let latest: { id: string; version: number; subject: string; body: string } | null = null;
    for (const entry of po.events) {
        if (entry.type !== 'PO_EMAIL_DRAFT_UPDATED' || !entry.details || typeof entry.details !== 'object' || Array.isArray(entry.details)) continue;
        const data = entry.details as Prisma.JsonObject;
        if (typeof data.version !== 'number' || !Number.isSafeInteger(data.version) || data.version <= 0 ||
            typeof data.subject !== 'string' || typeof data.body !== 'string') continue;
        if (!latest || data.version > latest.version)
            latest = { id: entry.id, version: data.version, subject: data.subject, body: data.body };
    }
    return latest;
};
const recipientRevision = (po: OrderDetail) => hash({
    orderId: po.id, orderUpdatedAt: po.updatedAt.toISOString(), recipient: po.recipientEmail,
    supplierEmail: po.supplier.email, supplierUpdatedAt: po.supplier.updatedAt.toISOString(),
    draftId: latestEmailDraft(po)?.id ?? null
});
/** Use the persisted PO, not the editable/LLM-generated PR draft. The reviewed
 * hash binds the exact recipient, subject, quantities, units and prices. */
const orderEmailPreview = async (tx: DB, po: OrderDetail) => {
    const lines = [...po.items].sort((a, b) => a.id.localeCompare(b.id)).map((item, i) => {
        const product = item.requestItem.ingredient ?? item.requestItem.product ?? item.requestItem.inventory?.product;
        const label = product ? product.name + ' (' + product.sku + ')' : 'Mặt hàng chưa xác định';
        const baseUnit = item.requestItem.ingredient?.baseUnit ?? item.requestItem.inventory?.unit;
        const conversion = baseUnit && (!item.conversionToBase.eq(1) || item.unit !== baseUnit)
            ? '\n   Quy cách: 1 ' + item.unit + ' = ' + item.conversionToBase.toString().replace('.', ',') + ' ' + baseUnit : '';
        return `${i + 1}. ${label}\n   Số lượng đặt: ${item.quantityOrdered.toLocaleString('vi-VN')} ${item.unit}${conversion}\n   Đơn giá: ${formatOrderMoney(item.unitPrice, po.currency)}/${item.unit}\n   Thành tiền: ${formatOrderMoney(item.unitPrice.mul(item.quantityOrdered), po.currency)}`;
    });
    const total = po.items.reduce((sum, item) => sum.add(item.unitPrice.mul(item.quantityOrdered)), zero);
    const defaultSubject = 'Đặt hàng - ' + po.code;
    const defaultBody = [
        'Kính gửi ' + po.supplierName + ',', '',
        'Chúng tôi gửi Quý nhà cung cấp thông tin đặt hàng như sau:', '',
        'Mã đơn mua: ' + po.code,
        'Ngày lập: ' + po.createdAt.toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }), '',
        'CHI TIẾT ĐẶT HÀNG', '', lines.join('\n\n'), '',
        'Tổng giá trị đơn mua: ' + formatOrderMoney(total, po.currency), '',
        'Vui lòng xác nhận số lượng có thể cung ứng, thời gian giao hàng dự kiến và hạn sử dụng của hàng giao. Nếu có thay đổi về giá hoặc quy cách, vui lòng phản hồi trước khi giao hàng.',
        '', 'Xin cảm ơn Quý nhà cung cấp.', 'Trân trọng.'
    ].join('\n');
    const attempt = [...po.dispatchAttempts].reverse().find(row => row.mode === 'SMTP');
    const draft = latestEmailDraft(po);
    const reserved = attempt ? po.events.find(entry =>
        entry.type === 'SMTP_SUBMISSION_RESERVED' && entry.requestId === attempt.requestId) : undefined;
    const reservedDetails = reserved?.details;
    const snapshot = reservedDetails && typeof reservedDetails === 'object' && !Array.isArray(reservedDetails)
        ? (reservedDetails as Prisma.JsonObject).emailSnapshot : null;
    const snapshotObj = snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot)
        ? (snapshot as Prisma.JsonObject) : null;
    const sentContent = snapshotObj &&
        typeof snapshotObj.to === 'string' && typeof snapshotObj.subject === 'string' && typeof snapshotObj.body === 'string'
        ? {
            accountId: typeof snapshotObj.accountId === 'string' && snapshotObj.accountId.trim() ? snapshotObj.accountId : null,
            configurationVersion: typeof snapshotObj.configurationVersion === 'number' ? snapshotObj.configurationVersion : null,
            provider: typeof snapshotObj.provider === 'string' && snapshotObj.provider.trim() ? snapshotObj.provider : null,
            from: typeof snapshotObj.from === 'string' && snapshotObj.from.trim() ? snapshotObj.from : null,
            replyTo: typeof snapshotObj.replyTo === 'string' && snapshotObj.replyTo.trim() ? snapshotObj.replyTo : null,
            to: snapshotObj.to,
            subject: snapshotObj.subject,
            body: snapshotObj.body
        } : null;
    const sender = attempt ? null : await emailService.resolvePurchaseOrderSender(tx);
    const accountId = attempt ? (sentContent?.accountId ?? null) : (sender?.accountId ?? null);
    const configurationVersion = attempt ? (sentContent?.configurationVersion ?? null) : (sender?.configurationVersion ?? null);
    const provider = attempt ? (sentContent?.provider ?? null) : (sender?.provider ?? null);
    const storeName = sender?.storeName ?? '';
    const from = attempt ? (sentContent?.from ?? null) : (sender?.from ?? null);
    const replyTo = attempt ? (sentContent?.replyTo ?? null) : (sender?.replyTo ?? null);
    const senderVerificationStatus = attempt
        ? (sentContent?.from ? 'HISTORICAL_SNAPSHOT' as const : 'HISTORICAL_MISSING' as const)
        : (sender?.verificationStatus ?? 'UNVERIFIED' as const);
    const to = sentContent?.to ?? po.recipientEmail?.trim() ?? '';
    const subject = sentContent?.subject ?? draft?.subject ?? defaultSubject;
    const body = sentContent?.body ?? draft?.body ?? defaultBody;
    const contentSource = sentContent ? 'SEND_SNAPSHOT' as const : attempt ? 'LEGACY_PREVIEW' as const :
        draft ? 'DRAFT' as const : 'TEMPLATE' as const;
    const previewHash = hash({
        orderId: po.id, accountId, configurationVersion, provider, from, replyTo, to, subject, body
    });
    const emailState = !attempt ? 'NOT_SENT' : attempt.providerStatus === 'SMTP_ACCEPTED' ? 'SMTP_ACCEPTED' :
        attempt.providerStatus === 'SUBMISSION_RESERVED' ? 'SUBMISSION_RESERVED' : 'UNKNOWN';
    const editableOrder = po.status === 'CREATED' && po.dispatchAttempts.length === 0 &&
        !po.supplier.deletedAt && po.supplier.status === 'ACTIVE';
    const request = editableOrder ? await tx.purchaseRequest.findUnique({
        where: { id: po.purchaseRequestId },
        select: { status: true, approvedBy: true, approvedAt: true, supplierId: true }
    }) : null;
    const approvedRequest = !!request && request.status === 'APPROVED' &&
        !!request.approvedBy && !!request.approvedAt && request.supplierId === po.supplierId;
    const canEditRecipient = editableOrder && approvedRequest;
    let blockedReason: string | null = null;
    if (emailState === 'SMTP_ACCEPTED')
        blockedReason = 'Máy chủ gửi thư đã tiếp nhận email này. Không gửi lại; cần chờ nhà cung cấp phản hồi.';
    else if (attempt)
        blockedReason = 'Lần gửi email trước chưa xác nhận được kết quả cuối cùng. Cần đối soát, không gửi lại.';
    else if (po.status !== 'CREATED')
        blockedReason = 'Đơn mua không còn ở trạng thái mới lập nên không thể gửi email đặt hàng lần đầu.';
    else if (!po.items.length)
        blockedReason = 'Đơn mua chưa có mặt hàng.';
    else if (po.supplier.deletedAt || po.supplier.status !== 'ACTIVE')
        blockedReason = 'Nhà cung cấp ' + po.supplierName + ' không còn hoạt động.';
    else if (!emailAddress.test(to))
        blockedReason = 'Đơn mua chưa có địa chỉ email hợp lệ. Chọn Sửa email để bổ sung người nhận.';
    else if (isExampleEmail(to))
        blockedReason = 'Email ' + to + ' là địa chỉ mẫu, không thể nhận thư thật. Chọn Sửa email và lưu địa chỉ hợp lệ.';
    else if (po.supplier.email?.trim() !== to)
        blockedReason = 'Email nhà cung cấp đã thay đổi. Chọn Sửa email để đồng bộ địa chỉ cho đơn mua chưa gửi.';
    else {
        if (!approvedRequest)
            blockedReason = 'Yêu cầu nhập không còn phê duyệt hợp lệ hoặc nhà cung cấp không khớp đơn mua.';
        else {
            try {
                await eligibleSupplier(tx, po.supplierId, [...new Set(po.items.flatMap(item => item.ingredientId ? [item.ingredientId] : []))]);
                for (const item of po.items.filter(row => !row.ingredientId)) {
                    const inventoryId = item.requestItem.inventoryId;
                    const inventory = inventoryId ? await tx.inventory.findUnique({ where: { id: inventoryId }, include: { product: true } }) : null;
                    if (!inventory || (item.requestItem.productId && item.requestItem.productId !== inventory.productId) ||
                        !inventory.product.isActive || inventory.product.requiresRecipe || inventory.product.deletedAt || inventory.product.pendingDeleteUntil)
                        throw new HttpError(409, 'Sản phẩm đóng gói hoặc liên kết kho không còn hợp lệ.', 'PO_PRODUCT_INVENTORY_INVALID');
                    const mapping = await tx.supplierProduct.findUnique({ where: { supplierId_productId: { supplierId: po.supplierId, productId: inventory.productId } } });
                    if (!mapping) throw new HttpError(409, 'Nhà cung cấp không còn liên kết với sản phẩm đóng gói.', 'PO_SUPPLIER_LINK_MISSING');
                    if (mapping.conversionQuantity === null || mapping.conversionQuantity <= 0 ||
                        mapping.conversionTargetUnit !== inventory.unit || mapping.purchaseUnit?.trim() !== item.unit ||
                        !item.conversionToBase.eq(mapping.conversionQuantity))
                        throw new HttpError(409, 'Quy cách đặt hàng đã thay đổi. Cần kiểm tra lại đơn mua.', 'PO_CONVERSION_UNIT_MISMATCH');
                    if (item.quantityOrdered <= 0 || !Number.isSafeInteger(item.quantityOrdered) || !item.unitPrice.gt(0) ||
                        !mapping.price.mul(mapping.conversionQuantity).eq(item.unitPrice) ||
                        item.conversionToBase.mul(item.quantityOrdered).lt(mapping.minOrderQuantity))
                        throw new HttpError(409, 'Số lượng hoặc giá đặt hàng không còn phù hợp với nhà cung cấp. Cần kiểm tra lại đơn mua.', 'PO_PRODUCT_TERMS_CHANGED');
                }
            } catch (error) {
                if (!(error instanceof HttpError)) throw error;
                blockedReason = error.message;
            }
        }
        if (!blockedReason && !emailEnabled())
            blockedReason = 'Hệ thống chưa bật chức năng gửi email đặt hàng thật. Liên hệ quản trị viên để bật gửi email PO.';
        if (!blockedReason && sender && !sender.ok)
            blockedReason = sender.blockedReason;
        if (!blockedReason && sender?.mode !== 'DYNAMIC_ACCOUNT' && (!process.env.SMTP_HOST || !process.env.SMTP_USER || !process.env.SMTP_PASS))
            blockedReason = 'Hệ thống chưa cấu hình đầy đủ dịch vụ gửi email. Liên hệ quản trị viên kiểm tra cấu hình.';
    }
    const canSend = blockedReason === null;
    return { orderId: po.id, code: po.code, status: po.status,
        accountId, configurationVersion, provider, storeName,
        from, replyTo, senderVerificationStatus,
        to, subject, body, previewHash,
        blockedReason, emailState, lastAttemptAt: attempt?.createdAt ?? null,
        smtpEnabled: emailEnabled(), canSend, canEditRecipient,
        supplierEmail: po.supplier.email ?? '', recipientRevision: recipientRevision(po),
        contentSource, defaultSubject, defaultBody,
        externalDeliveryVerified: false as const };
};
const demand = async (tx: DB, id: string) =>
    tx.purchaseRequest.findUniqueOrThrow({ where: { id },
        include: { items: true, supplier: { include: { ingredients: true } } } });
const orderTransaction = async <T>(id: string, job: (tx: DB, order: Awaited<ReturnType<typeof detail>>) => Promise<T>): Promise<T> =>
    prisma.$transaction(async tx => {
        const found = await tx.purchaseOrder.findUnique({ where: { id }, select: { purchaseRequestId: true } });
        if (!found) throw new HttpError(404, 'Không tìm thấy PO.');
        await lockRequest(tx, found.purchaseRequestId);
        await lockOrder(tx, id);
        return job(tx, await detail(tx, id));
    }, { timeout: 20000 });
const event = async (tx: DB, orderId: string, requestId: string, type: string, actor: Actor, payload: unknown,
    details: Prisma.InputJsonValue) => {
    const existing = await tx.purchaseOrderEvent.findUnique({ where: { requestId } });
    if (existing) {
        if (existing.purchaseOrderId !== orderId || existing.type !== type ||
            existing.actorId !== actor.id || existing.payloadHash !== hash(payload))
            throw new HttpError(409, 'requestId đã sử dụng cho hành động/nội dung khác.');
        return true;
    }
    await tx.purchaseOrderEvent.create({ data: {
        purchaseOrderId: orderId, requestId, type, actorId: actor.id, payloadHash: hash(payload), details
    } });
    return false;
};
const eligibleSupplier = async (tx: DB, supplierId: string, ingredientIds: string[]) => {
    const supplier = await tx.supplier.findUnique({ where: { id: supplierId },
        include: { ingredients: { where: { ingredientId: { in: ingredientIds } } } } });
    if (!supplier || supplier.deletedAt)
        throw new HttpError(409, 'Nhà cung cấp đã chọn không còn tồn tại hoặc đã bị xóa.', 'PO_SUPPLIER_NOT_FOUND');
    if (supplier.status !== 'ACTIVE')
        throw new HttpError(409, 'Nhà cung cấp ' + supplier.name + ' đang ngừng hoạt động.', 'PO_SUPPLIER_INACTIVE');
    const ingredients = await tx.ingredient.findMany({ where: { id: { in: ingredientIds }, isActive: true, deletedAt: null } });
    if (ingredients.length !== ingredientIds.length) {
        const missing = ingredientIds.filter(id => !ingredients.some(i => i.id === id));
        const inactive = await tx.ingredient.findMany({ where: { id: { in: missing } }, select: { id: true, name: true } });
        const names = missing.map(id => inactive.find(row => row.id === id)?.name || id);
        throw new HttpError(409, 'Nguyên liệu không còn hoạt động hoặc không tồn tại: ' + names.join(', ') + '.', 'PO_INGREDIENT_UNAVAILABLE');
    }
    for (const ingredient of ingredients) {
        const prefix = supplier.name + ' — ' + ingredient.name + ': ';
        const link = supplier.ingredients.find(x => x.ingredientId === ingredient.id);
        if (!link) throw new HttpError(409, prefix + 'chưa có liên kết cung cấp. Hãy bổ sung tại trang Nhà cung cấp.', 'PO_SUPPLIER_LINK_MISSING');
        if (!link.conversionQuantity.gt(0))
            throw new HttpError(409, prefix + 'số lượng quy đổi trong mỗi đơn vị mua phải lớn hơn 0.', 'PO_CONVERSION_QUANTITY_INVALID');
        if (!link.conversionTargetUnit || link.conversionTargetUnit !== ingredient.baseUnit)
            throw new HttpError(409, prefix + 'đơn vị quy đổi đang là ' + (link.conversionTargetUnit || 'chưa nhập') +
                ', phải là ' + ingredient.baseUnit + ' theo kho. Hãy sửa quy cách tại trang Nhà cung cấp.', 'PO_CONVERSION_UNIT_MISMATCH');
    }
    return supplier;
};
const requireApprovedDemand = (r: Awaited<ReturnType<typeof demand>>) => {
    if (r.status !== 'APPROVED' || !r.approvedBy || !r.approvedAt)
        throw new HttpError(409, 'Yêu cầu nhập hàng chưa có phê duyệt hợp lệ của ADMIN.', 'PO_REQUEST_NOT_APPROVED');
};
/** Shared read-only readiness check and creation preparation. The actual POST
 * calls this again while holding the PR lock; a successful preview is not authority. */
const prepareOrder = async (tx: DB, r: Awaited<ReturnType<typeof demand>>) => {
    const existing = await tx.purchaseOrder.findFirst({ where: {
        purchaseRequestId: r.id, status: { notIn: ['REJECTED', 'CANCELLED'] }
    }, select: { code: true } });
    if (existing) throw new HttpError(409, 'Yêu cầu này đã có đơn mua ' + existing.code + '. Không tạo thêm đơn mua.', 'PO_ALREADY_EXISTS');
    if (!r.items.length) throw new HttpError(409, 'Yêu cầu nhập hàng chưa có mặt hàng.', 'PO_ITEMS_MISSING');
    if (!r.supplierId) throw new HttpError(409, 'Yêu cầu nhập hàng chưa được gán nhà cung cấp.', 'PO_SUPPLIER_MISSING');
    const missingItem = r.items.find(item => !item.ingredientId && !item.productId && !item.inventoryId);
    if (missingItem) throw new HttpError(409, 'Yêu cầu có dòng hàng chưa xác định được nguyên liệu hoặc sản phẩm.', 'PO_ITEM_REFERENCE_MISSING');
    const supplier = await eligibleSupplier(tx, r.supplierId,
        [...new Set(r.items.flatMap(item => item.ingredientId ? [item.ingredientId] : []))]);
    const poItems = await Promise.all(r.items.map(async item => {
        const remaining = item.quantity - item.quantityReceived;
        if (remaining <= 0) throw new HttpError(409, 'Yêu cầu không còn số lượng cần đặt cho một hoặc nhiều mặt hàng.', 'PO_NO_REMAINING_QUANTITY');
        if (item.ingredientId) {
            const mapping = supplier.ingredients.find(m => m.ingredientId === item.ingredientId)!;
            if (item.aggregationUnit && (remaining < mapping.minOrderQuantity ||
                !item.unitPrice?.eq(mapping.pricePerBaseUnit.mul(mapping.conversionQuantity).toDecimalPlaces(2))))
                throw new HttpError(409, 'Giá hoặc MOQ nguyên liệu tổng hợp đã thay đổi; cần xem xét lại yêu cầu.');
            const ingredient = await tx.ingredient.findUniqueOrThrow({ where: { id: item.ingredientId }, select: { name: true, baseUnit: true } });
            return { purchaseRequestItemId: item.id, ingredientId: item.ingredientId,
                quantityOrdered: remaining, unit: mapping.purchaseUnit,
                conversionToBase: mapping.conversionQuantity, unitPrice: item.unitPrice ?? zero,
                name: ingredient.name, baseUnit: ingredient.baseUnit, productId: null, inventoryId: null };
        }
        // Product PR quantities and prices are stored in inventory units.
        // A PO is expressed in supplier purchase units, without rounding up
        // an already approved demand or changing its approved total.
        const inventory = item.inventoryId ? await tx.inventory.findUnique({
            where: { id: item.inventoryId },
            include: { product: { select: { id: true, name: true, isActive: true, requiresRecipe: true, deletedAt: true, pendingDeleteUntil: true } } }
        }) : null;
        if (!inventory || (item.productId && item.productId !== inventory.productId))
            throw new HttpError(409, 'Dòng sản phẩm chưa có liên kết kho đúng với yêu cầu đã duyệt.', 'PO_PRODUCT_INVENTORY_INVALID');
        const product = inventory.product;
        const prefix = supplier.name + ' — ' + product.name + ': ';
        if (!product.isActive || product.requiresRecipe || product.deletedAt || product.pendingDeleteUntil)
            throw new HttpError(409, prefix + 'sản phẩm đóng gói không còn hoạt động hoặc đang chờ xóa.', 'PO_PRODUCT_UNAVAILABLE');
        const mapping = await tx.supplierProduct.findUnique({ where: {
            supplierId_productId: { supplierId: supplier.id, productId: product.id }
        } });
        if (!mapping) throw new HttpError(409, prefix + 'chưa có liên kết cung cấp sản phẩm.', 'PO_SUPPLIER_LINK_MISSING');
        if (!mapping.purchaseUnit?.trim())
            throw new HttpError(409, prefix + 'chưa có đơn vị đặt hàng.', 'PO_PURCHASE_UNIT_MISSING');
        if (mapping.conversionTargetUnit !== inventory.unit)
            throw new HttpError(409, prefix + 'đơn vị quy đổi phải là ' + inventory.unit + ' theo kho; hiện đang là ' +
                (mapping.conversionTargetUnit || 'chưa nhập') + '.', 'PO_CONVERSION_UNIT_MISMATCH');
        const factor = mapping.conversionQuantity;
        if (factor === null || !Number.isSafeInteger(factor) || factor <= 0 || factor > 2147483647)
            throw new HttpError(409, prefix + 'số lượng trong mỗi đơn vị đặt hàng phải là số nguyên dương hợp lệ.', 'PO_CONVERSION_QUANTITY_INVALID');
        const purchaseUnit = mapping.purchaseUnit.trim();
        if (normalizeUnitString(purchaseUnit) === normalizeUnitString(inventory.unit) || isKnownUnit(purchaseUnit)) {
            let standardValid = false;
            try { standardValid = getUnitConversionFactor(purchaseUnit, inventory.unit).eq(factor); } catch { /* incompatible units */ }
            if (!standardValid) throw new HttpError(409, prefix + 'quy cách không đúng quy đổi chuẩn giữa các đơn vị.', 'PO_CONVERSION_QUANTITY_INVALID');
        }
        if (!Number.isSafeInteger(mapping.minOrderQuantity) || mapping.minOrderQuantity <= 0)
            throw new HttpError(409, prefix + 'chưa có số lượng đặt tối thiểu hợp lệ.', 'PO_MOQ_INVALID');
        if (remaining < mapping.minOrderQuantity)
            throw new HttpError(409, prefix + 'số lượng còn đặt ' + remaining + ' ' + inventory.unit +
                ' thấp hơn MOQ hiện tại ' + mapping.minOrderQuantity + ' ' + inventory.unit + '. Cần xem xét lại yêu cầu.', 'PO_MOQ_NOT_MET');
        if (remaining % factor !== 0)
            throw new HttpError(409, prefix + remaining + ' ' + inventory.unit + ' không chia hết cho quy cách 1 ' +
                purchaseUnit + ' = ' + factor + ' ' + inventory.unit + '. Cần xem xét lại yêu cầu, không tự làm tròn tăng số lượng.', 'PO_PACK_QUANTITY_MISMATCH');
        if (!item.unitPrice?.gt(0) || !mapping.price.gt(0))
            throw new HttpError(409, prefix + 'thiếu giá nhập hợp lệ trong yêu cầu hoặc liên kết nhà cung cấp.', 'PO_PRICE_INVALID');
        if (!mapping.price.eq(item.unitPrice))
            throw new HttpError(409, prefix + 'giá nhập hiện tại ' + mapping.price.toFixed(2) + ' đ/' + inventory.unit +
                ' khác giá đã duyệt ' + item.unitPrice.toFixed(2) + ' đ/' + inventory.unit + '. Cần xem xét lại yêu cầu.', 'PO_PRICE_CHANGED');
        const packPrice = item.unitPrice.mul(factor);
        if (packPrice.gt('9999999999.99'))
            throw new HttpError(409, prefix + 'giá mỗi đơn vị đặt hàng vượt giới hạn lưu trữ.', 'PO_PRICE_INVALID');
        return { purchaseRequestItemId: item.id, ingredientId: null,
            quantityOrdered: remaining / factor, unit: purchaseUnit,
            conversionToBase: new Prisma.Decimal(factor), unitPrice: packPrice,
            name: product.name, baseUnit: inventory.unit, productId: product.id, inventoryId: inventory.id };
    }));
    for (const item of poItems) {
        const source = r.items.find(row => row.id === item.purchaseRequestItemId)!;
        if (source.aggregationUnit && (source.aggregationUnit !== item.unit ||
            !source.aggregationConversionToBase?.eq(item.conversionToBase)))
            throw new HttpError(409, 'Quy cách của PR tổng hợp đã thay đổi; cần xem xét lại yêu cầu.', 'PO_AGGREGATION_CONVERSION_CHANGED');
    }
    const previewItems = poItems.map(item => ({
        purchaseRequestItemId: item.purchaseRequestItemId, name: item.name,
        ingredientId: item.ingredientId, productId: item.productId, inventoryId: item.inventoryId,
        quantityOrdered: item.quantityOrdered, unit: item.unit, baseUnit: item.baseUnit,
        conversionToBase: item.conversionToBase.toString(),
        baseQuantity: item.conversionToBase.mul(item.quantityOrdered).toString(),
        unitPrice: item.unitPrice.toFixed(2), total: item.unitPrice.mul(item.quantityOrdered).toFixed(2)
    })).sort((a, b) => a.purchaseRequestItemId.localeCompare(b.purchaseRequestItemId));
    const total = poItems.reduce((sum, item) => sum.add(item.unitPrice.mul(item.quantityOrdered)), zero).toFixed(2);
    const previewHash = hash({ requestId: r.id, approvedAt: r.approvedAt?.toISOString(), supplierId: supplier.id,
        currency: 'VND', items: previewItems, total });
    return { supplier, poItems, previewItems, total, previewHash };
};
const evidenceAt = (poCreated: Date, input: PoDecisionInput | PoCancelResolutionInput): Date => {
    const observed = input.observedAt ? new Date(input.observedAt) : new Date();
    if (!Number.isFinite(observed.getTime()) ||
        observed.getTime() < poCreated.getTime() - 1000 ||
        observed.getTime() > Date.now() + 5 * 60 * 1000)
        throw new HttpError(409, 'Bằng chứng không thuộc thời điểm hợp lệ của PO (stale/future).');
    return observed;
};
const captureSupplierEvidence = async (tx: DB, po: Awaited<ReturnType<typeof detail>>,
    input: PoDecisionInput, actor: Actor, decision: string) => {
    if (input.source === 'SUPPLIER_DOCUMENT' && !input.sourceIdentity)
        throw new HttpError(409, 'Tài liệu nhà cung cấp cần xác định danh tính nguồn.');
    const observed = evidenceAt(po.createdAt, input);
    const sourceIdentity = input.sourceIdentity ?? 'ADMIN:' + actor.id;
    const fingerprint = hash({
        ...(decision === 'CONFIRMED' && po.status === 'CREATED' && input.source === 'ADMIN_ATTESTATION'
            ? { purchaseOrderId: po.id } : {}),
        supplierId: po.supplierId, sourceIdentity: sourceIdentity.trim().toLowerCase(),
        evidenceReference: input.evidenceReference.trim().toLowerCase(), decision });
    await tx.purchaseSupplierEvidence.create({ data: {
        requestId: input.requestId, evidenceFingerprint: fingerprint, purchaseOrderId: po.id, decision,
        source: input.source, sourceIdentity, evidenceReference: input.evidenceReference,
        observedAt: observed, actorId: actor.id, verificationStatus: 'NOT_VERIFIED_EXTERNAL'
    } });
    return { source: input.source, sourceIdentity, observedAt: observed.toISOString(),
        evidenceFingerprint: fingerprint, externalProviderVerified: false };
};

export const purchaseOrderService = {
    async createSourcingHold(input: PurchasingHoldInput, actor: Actor) {
        onlyAdmin(actor);
        const source = input.demandSourceKey ?? 'supplier-hold:' + input.requestId;
        return prisma.$transaction(async tx => {
            await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${'purchasing-demand:' + input.ingredientId}))::text`;
            const prior = await tx.purchaseRequest.findUnique({ where: { demandSourceKey: source }, include: { items: true } });
            if (prior) {
                if (prior.requestedBy !== actor.id || prior.demandHash !== hash(input))
                    throw new HttpError(409, 'Nguồn nhu cầu đã sử dụng với nội dung khác.');
                return { request: prior, replayed: true };
            }
            const ingredient = await tx.ingredient.findFirst({ where: {
                id: input.ingredientId, isActive: true, deletedAt: null
            } });
            if (!ingredient) throw new HttpError(404, 'Không tìm thấy nguyên liệu cần mua.');
            const available = await tx.supplierIngredient.findFirst({ where: {
                ingredientId: input.ingredientId, supplier: { status: 'ACTIVE', deletedAt: null },
                conversionTargetUnit: ingredient.baseUnit, conversionQuantity: { gt: 0 }
            } });
            if (available) throw new HttpError(409, 'Đã có nhà cung cấp hợp lệ; tạo Purchase Request theo luồng thường.');
            // A distinct source retains its own demand identity. Aggregation requires
            // an explicit ADMIN action; different source keys never silently merge.
            return { request: await tx.purchaseRequest.create({ data: {
                requestNumber: 'PR-HOLD-' + randomUUID(), status: 'PENDING',
                requestedBy: actor.id, supplierId: null, notes: input.reason,
                supplierHoldReason: 'NO_ELIGIBLE_SUPPLIER', demandSourceKey: source,
                demandHash: hash(input), items: { create: [{
                    ingredientId: ingredient.id, quantity: input.quantity,
                    unitPrice: null, notes: input.reason
                }] }
            }, include: { items: true } }), replayed: false };
        }, { timeout: 20000 });
    },

    async assignSupplier(id: string, input: PurchasingAssignInput, actor: Actor) {
        onlyAdmin(actor);
        return prisma.$transaction(async tx => {
            await lockRequest(tx, id);
            const r = await demand(tx, id);
            if (r.supplierAssignmentRequestId) {
                if (r.supplierAssignmentRequestId !== input.requestId ||
                    r.supplierAssignmentHash !== hash(input)) throw new HttpError(409, 'Đã chọn nhà cung cấp cho phiếu này.');
                return { request: r, replayed: true };
            }
            const assignableHoldReasons = new Set([
                'NO_ELIGIBLE_SUPPLIER',
                'PRELIMINARY_NO_CONSUMPTION_HISTORY',
                'PRELIMINARY_SUPPLY_VERIFICATION_REQUIRED'
            ]);
            const canAssign = r.status === 'PENDING' && (
                (r.supplierId === null && r.supplierHoldReason === 'NO_ELIGIBLE_SUPPLIER') ||
                (r.supplierHoldReason !== null && assignableHoldReasons.has(r.supplierHoldReason))
            );
            if (!canAssign) {
                throw new HttpError(409, 'Chỉ phân công hoặc xác nhận nhà cung cấp cho yêu cầu đang chờ bổ sung/xác minh.');
            }
            const ingredientIds = [...new Set(r.items.flatMap(i => i.ingredientId ? [i.ingredientId] : []))];
            const supplier = await eligibleSupplier(tx, input.supplierId, ingredientIds);
            let total = zero;
            for (const item of r.items) {
                if (item.ingredientId) {
                    const mapping = supplier.ingredients.find(m => m.ingredientId === item.ingredientId);
                    if (!mapping) throw new HttpError(409, 'Thiếu quy cách nhà cung cấp.');
                    const unitPrice = mapping.pricePerBaseUnit.mul(mapping.conversionQuantity).toDecimalPlaces(2);
                    await tx.purchaseRequestItem.update({ where: { id: item.id }, data: { unitPrice } });
                    total = total.add(unitPrice.mul(item.quantity));
                    continue;
                }
                const inventory = item.inventoryId
                    ? await tx.inventory.findUnique({
                        where: { id: item.inventoryId },
                        include: { product: { select: { id: true, name: true, isActive: true, requiresRecipe: true, deletedAt: true, pendingDeleteUntil: true } } }
                    })
                    : item.productId
                        ? await tx.inventory.findUnique({
                            where: { productId: item.productId },
                            include: { product: { select: { id: true, name: true, isActive: true, requiresRecipe: true, deletedAt: true, pendingDeleteUntil: true } } }
                        })
                        : null;
                if (!inventory || (item.productId && item.productId !== inventory.productId))
                    throw new HttpError(409, 'Dòng sản phẩm chưa có liên kết kho hợp lệ để gán nhà cung cấp.', 'PO_PRODUCT_INVENTORY_INVALID');
                const product = inventory.product;
                const prefix = supplier.name + ' — ' + product.name + ': ';
                if (!product.isActive || product.requiresRecipe || product.deletedAt || product.pendingDeleteUntil)
                    throw new HttpError(409, prefix + 'sản phẩm đóng gói không còn hoạt động hoặc đang chờ xóa.', 'PO_PRODUCT_UNAVAILABLE');
                const mapping = await tx.supplierProduct.findUnique({
                    where: { supplierId_productId: { supplierId: supplier.id, productId: product.id } }
                });
                if (!mapping) throw new HttpError(409, prefix + 'chưa có liên kết cung cấp sản phẩm.', 'PO_SUPPLIER_LINK_MISSING');
                if (!mapping.purchaseUnit?.trim())
                    throw new HttpError(409, prefix + 'chưa có đơn vị đặt hàng.', 'PO_PURCHASE_UNIT_MISSING');
                if (mapping.conversionTargetUnit !== inventory.unit)
                    throw new HttpError(409, prefix + 'đơn vị quy đổi phải là ' + inventory.unit + ' theo kho; hiện đang là ' +
                        (mapping.conversionTargetUnit || 'chưa nhập') + '.', 'PO_CONVERSION_UNIT_MISMATCH');
                const factor = mapping.conversionQuantity;
                if (factor === null || !Number.isSafeInteger(factor) || factor <= 0 || factor > 2147483647)
                    throw new HttpError(409, prefix + 'số lượng trong mỗi đơn vị đặt hàng phải là số nguyên dương hợp lệ.', 'PO_CONVERSION_QUANTITY_INVALID');
                const purchaseUnit = mapping.purchaseUnit.trim();
                if (normalizeUnitString(purchaseUnit) === normalizeUnitString(inventory.unit) || isKnownUnit(purchaseUnit)) {
                    let standardValid = false;
                    try { standardValid = getUnitConversionFactor(purchaseUnit, inventory.unit).eq(factor); } catch { /* incompatible units */ }
                    if (!standardValid) throw new HttpError(409, prefix + 'quy cách không đúng quy đổi chuẩn giữa các đơn vị.', 'PO_CONVERSION_QUANTITY_INVALID');
                }
                if (!Number.isSafeInteger(mapping.minOrderQuantity) || mapping.minOrderQuantity <= 0)
                    throw new HttpError(409, prefix + 'chưa có số lượng đặt tối thiểu hợp lệ.', 'PO_MOQ_INVALID');
                if (!mapping.price.gt(0))
                    throw new HttpError(409, prefix + 'thiếu giá nhập hợp lệ trong liên kết nhà cung cấp.', 'PO_PRICE_INVALID');
                const adjustedQty = (item.quantity < mapping.minOrderQuantity || item.quantity % factor !== 0)
                    ? Math.ceil(Math.max(item.quantity, mapping.minOrderQuantity) / factor) * factor
                    : item.quantity;
                await tx.purchaseRequestItem.update({
                    where: { id: item.id },
                    data: { unitPrice: mapping.price, quantity: adjustedQty }
                });
                total = total.add(mapping.price.mul(adjustedQty));
            }
            return { request: await tx.purchaseRequest.update({ where: { id },
                data: { supplierId: supplier.id, supplierHoldReason: null, supplierAssignedById: actor.id,
                    supplierAssignedAt: new Date(), supplierAssignmentRequestId: input.requestId,
                    supplierAssignmentHash: hash(input), totalAmount: total },
                include: { items: true, supplier: true } }), replayed: false };
        }, { timeout: 20000 });
    },
    async list(actor: Actor) {
        if (actor.role === 'STAFF') {
            // Operational identifiers only; never expose supplier, prices or invoice data.
            return prisma.purchaseOrder.findMany({
                where: { status: { in: ['CONFIRMED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'COMPLETED'] } },
                select: { id: true, code: true, status: true, createdAt: true },
                orderBy: [{ createdAt: 'desc' }, { id: 'desc' }]
            });
        }
        onlyAdmin(actor);
        return prisma.purchaseOrder.findMany({
            select: { id: true, code: true, status: true, createdAt: true, purchaseRequestId: true,
                supplierName: true, currency: true,
                items: { select: { ingredientId: true, quantityOrdered: true, quantityReceived: true, unit: true, unitPrice: true } },
                invoices: { select: { status: true }, orderBy: { createdAt: 'desc' } },
                _count: { select: { receipts: true, discrepancies: true, supplierReturns: true } }
            },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }]
        });
    },

    async get(id: string, actor: Actor) {
        onlyAdmin(actor);
        return prisma.$transaction(tx => detail(tx, id));
    },

    async emailPreview(id: string, actor: Actor) {
        onlyAdmin(actor);
        return prisma.$transaction(async tx => {
            const found = await tx.purchaseOrder.findUnique({ where: { id }, select: { id: true } });
            if (!found) throw new HttpError(404, 'Không tìm thấy PO.');
            return orderEmailPreview(tx, await detail(tx, id));
        }, { isolationLevel: 'RepeatableRead' });
    },

    /** Explicit ADMIN draft edit before the first dispatch. The saved
     * correspondence is separate from approved quantities and prices. */
    async updateEmailRecipient(id: string, input: PoEmailRecipientInput, actor: Actor) {
        onlyAdmin(actor);
        const email = input.email.trim();
        const hasContent = input.subject !== undefined && input.body !== undefined;
        const eventType = hasContent ? 'PO_EMAIL_DRAFT_UPDATED' : 'PO_EMAIL_RECIPIENT_UPDATED';
        return orderTransaction(id, async (tx, po) => {
            const previous = await tx.purchaseOrderEvent.findUnique({ where: { requestId: input.requestId } });
            if (previous) {
                await event(tx, id, input.requestId, eventType, actor, input, {});
                return orderEmailPreview(tx, po);
            }
            const preview = await orderEmailPreview(tx, po);
            if (!preview.canEditRecipient)
                throw new HttpError(409, 'Chỉ sửa email của đơn mua đã duyệt, chưa gửi và chưa có lần điều phối nào.', 'PO_EMAIL_EDIT_NOT_ALLOWED');
            if (preview.recipientRevision !== input.recipientRevision)
                throw new HttpError(409, 'Email hoặc đơn mua đã thay đổi. Hãy kiểm tra lại trước khi lưu.', 'PO_EMAIL_EDIT_STALE');
            const recipientChanged = email !== (po.recipientEmail?.trim() ?? '');
            const supplierChanged = email !== (po.supplier.email?.trim() ?? '');
            const syncSupplier = supplierChanged && (recipientChanged || input.confirmSupplierEmailUpdate);
            if ((recipientChanged || syncSupplier) && (!emailAddress.test(email) || isExampleEmail(email)))
                throw new HttpError(400, 'Nhập địa chỉ email thật, đúng định dạng; không sử dụng địa chỉ mẫu.', 'PO_EMAIL_RECIPIENT_INVALID');
            if (syncSupplier && !input.confirmSupplierEmailUpdate)
                throw new HttpError(400, 'Cần xác nhận cập nhật email liên hệ của nhà cung cấp.', 'PO_EMAIL_SUPPLIER_CONFIRM_REQUIRED');
            if (syncSupplier) {
                // Compare the supplier revision on write to prevent overwriting
                // a concurrent contact edit from supplier management.
                const updated = await tx.supplier.updateMany({
                    where: { id: po.supplierId, status: 'ACTIVE', deletedAt: null,
                        email: po.supplier.email, updatedAt: po.supplier.updatedAt },
                    data: { email }
                });
                if (updated.count !== 1)
                    throw new HttpError(409, 'Thông tin nhà cung cấp vừa thay đổi. Hãy tải lại email.', 'PO_EMAIL_EDIT_STALE');
            }
            if (recipientChanged)
                await tx.purchaseOrder.update({ where: { id }, data: { recipientEmail: email } });
            const priorDraft = latestEmailDraft(po);
            await event(tx, id, input.requestId, eventType, actor, input, {
                supplierId: po.supplierId, previousRecipient: po.recipientEmail,
                previousSupplierEmail: po.supplier.email, recipient: email,
                supplierEmailUpdated: syncSupplier,
                ...(hasContent ? { version: (priorDraft?.version ?? 0) + 1,
                    subject: input.subject!, body: input.body! } : {})
            });
            return orderEmailPreview(tx, await detail(tx, id));
        });
    },

    /** Manual ADMIN action only. Commit an attempt before SMTP; a crash,
     * timeout or ambiguous result must never cause an automatic second send.
     * SMTP acceptance is NOT delivery or supplier confirmation. */
    async sendEmail(id: string, input: PoEmailSendInput, actor: Actor) {
        onlyAdmin(actor);
        if (!emailEnabled()) throw new HttpError(409, 'Hệ thống chưa bật chức năng gửi email đặt hàng thật.', 'BLOCKED_POLICY');
        const prepared = await orderTransaction(id, async (tx, po) => {
            const old = await tx.purchaseDispatchAttempt.findUnique({ where: { requestId: input.requestId } });
            if (old) {
                const proof = await tx.purchaseOrderEvent.findUnique({ where: { requestId: input.requestId } });
                if (old.purchaseOrderId !== id || old.mode !== 'SMTP' || old.requestedById !== actor.id ||
                    proof?.payloadHash !== hash(input))
                    throw new HttpError(409, 'requestId đã được dùng khác nội dung.');
                return { order: po, attempt: old, preview: null, replayed: true };
            }
            const preview = await orderEmailPreview(tx, po);
            if (!preview.canSend || !preview.from || !preview.replyTo)
                throw new HttpError(409, preview.blockedReason || 'Đơn mua chưa đủ điều kiện gửi email.');
            if (preview.previewHash !== input.previewHash)
                throw new HttpError(409, 'Tài khoản gửi email hoặc nội dung đã thay đổi. Hãy tải lại bản xem trước trước khi gửi.', 'PO_EMAIL_PREVIEW_STALE');
            const transport = await emailService.resolveDispatchTransport(tx, {
                accountId: preview.accountId,
                configurationVersion: preview.configurationVersion
            });
            const attempt = await tx.purchaseDispatchAttempt.create({ data: {
                requestId: input.requestId, purchaseOrderId: id,
                attemptNumber: po.dispatchAttempts.length + 1, dispatchIdentity: preview.previewHash,
                recipientSnapshot: preview.to, mode: 'SMTP', providerStatus: 'SUBMISSION_RESERVED',
                requestedById: actor.id
            } });
            await event(tx, id, input.requestId, 'SMTP_SUBMISSION_RESERVED', actor, input,
                { previewHash: preview.previewHash, attemptId: attempt.id,
                    emailSnapshot: {
                        accountId: preview.accountId,
                        configurationVersion: preview.configurationVersion,
                        provider: preview.provider,
                        from: preview.from,
                        replyTo: preview.replyTo,
                        to: preview.to,
                        subject: preview.subject,
                        body: preview.body
                    },
                    externalDeliveryVerified: false });
            await tx.purchaseOrder.update({ where: { id }, data: { status: 'DISPATCH_UNKNOWN' } });
            return { order: await detail(tx, id), attempt, preview, transport, replayed: false };
        });
        if (prepared.replayed || !prepared.preview || !prepared.transport) return { order: prepared.order, replayed: true,
            externalDelivery: prepared.attempt.providerStatus === 'SMTP_ACCEPTED'
                ? 'SMTP_ACCEPTED_NOT_DELIVERY_VERIFIED' : 'SUBMISSION_UNKNOWN' };
        const preview = prepared.preview;
        const smtpTransport = prepared.transport;
        let accepted = false;
        let providerReference: string | null = null;
        try {
            const transporter = nodemailer.createTransport({
                ...smtpTransport,
                connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 20000
            });
            const fromAddress = preview.storeName
                ? { name: preview.storeName, address: preview.replyTo! }
                : preview.replyTo!;
            const response = await transporter.sendMail({
                from: fromAddress, replyTo: preview.replyTo!, to: preview.to, subject: preview.subject, text: preview.body
            });
            accepted = response.accepted.some(recipient => String(recipient).toLowerCase() === preview.to.toLowerCase()) &&
                response.rejected.length === 0;
            if (accepted && typeof response.messageId === 'string') providerReference = response.messageId.slice(0, 500);
        } catch {
            // A timeout/error cannot establish that the provider did not receive
            // the message. Keep an unknown outcome; do not resend.
        }
        return orderTransaction(id, async (tx, po) => {
            await tx.purchaseDispatchAttempt.update({ where: { id: prepared.attempt.id }, data: {
                providerStatus: accepted ? 'SMTP_ACCEPTED' : 'UNKNOWN', providerReference
            } });
            await event(tx, id, randomUUID(), 'SMTP_SUBMISSION_RESULT', actor,
                { attemptRequestId: input.requestId, accepted },
                { attemptRequestId: input.requestId, providerStatus: accepted ? 'SMTP_ACCEPTED' : 'UNKNOWN',
                    externalDeliveryVerified: false });
            if (accepted && po.status === 'DISPATCH_UNKNOWN')
                await tx.purchaseOrder.update({ where: { id }, data: { status: 'SMTP_SUBMITTED' } });
            return { order: await detail(tx, id), replayed: false,
                externalDelivery: accepted ? 'SMTP_ACCEPTED_NOT_DELIVERY_VERIFIED' : 'SUBMISSION_UNKNOWN' };
        });
    },

    async checkCreate(requestId: string, actor: Actor) {
        onlyAdmin(actor);
        return prisma.$transaction(async tx => {
            if (!await tx.purchaseRequest.findUnique({ where: { id: requestId }, select: { id: true } }))
                throw new HttpError(404, 'Không tìm thấy yêu cầu nhập hàng.');
            const r = await demand(tx, requestId);
            requireApprovedDemand(r);
            const { supplier, previewItems, total, previewHash } = await prepareOrder(tx, r);
            return { createPOAllowed: true, supplierId: supplier.id, supplierName: supplier.name, items: previewItems, total, previewHash };
        }, { isolationLevel: 'RepeatableRead' });
    },

    async create(input: PoCreateInput, actor: Actor) {
        onlyAdmin(actor);
        return prisma.$transaction(async tx => {
            await lockRequest(tx, input.purchaseRequestId);
            const r = await demand(tx, input.purchaseRequestId);
            requireApprovedDemand(r);
            const replay = await tx.purchaseOrderEvent.findUnique({ where: { requestId: input.requestId } });
            if (replay) {
                if (replay.type !== 'CREATED' || replay.actorId !== actor.id ||
                    replay.payloadHash !== hash(input)) throw new HttpError(409, 'requestId đã dùng cho nội dung khác.');
                return { order: await detail(tx, replay.purchaseOrderId), replayed: true };
            }
            const { supplier, poItems, previewItems, previewHash } = await prepareOrder(tx, r);
            if (poItems.some(item => !item.ingredientId) && !input.previewHash)
                throw new HttpError(409, 'Vui lòng kiểm tra và xác nhận quy cách, số lượng và đơn giá của đơn mua sản phẩm đóng gói trước khi tạo.', 'PO_PREVIEW_REQUIRED');
            if (input.previewHash && input.previewHash !== previewHash)
                throw new HttpError(409, 'Quy cách, giá hoặc số lượng đặt hàng đã thay đổi. Hãy kiểm tra và xác nhận lại đơn mua.', 'PO_PREVIEW_CHANGED');
            const po = await tx.purchaseOrder.create({ data: {
                code: 'PO-' + randomUUID(), purchaseRequestId: r.id,
                supplierId: supplier.id, supplierName: supplier.name,
                recipientEmail: supplier.email, currency: input.currency, createdById: actor.id,
                items: { create: poItems.map(({ name, baseUnit, productId, inventoryId, ...item }) => {
                    // Exclude preview-only fields from persisted PO items.
                    void name; void baseUnit; void productId; void inventoryId;
                    return { ...item, currency: input.currency };
                }) }
            } });
            await event(tx, po.id, input.requestId, 'CREATED', actor, input,
                { supplierId: supplier.id, purchaseRequestId: r.id, currency: input.currency,
                    approvedBy: r.approvedBy!, approvedAt: r.approvedAt!.toISOString(), items: previewItems });
            return { order: await detail(tx, po.id), replayed: false };
        }, { timeout: 20000 });
    },

    async consolidateApprovedRequestsToOrder(input: PoConsolidateInput, actor: Actor) {
        onlyAdmin(actor);
        const ids = [...new Set(input.purchaseRequestIds)].sort();
        if (ids.length < 2 || ids.length !== input.purchaseRequestIds.length) {
            throw new HttpError(400, 'Cần ít nhất hai Purchase Request nguồn khác nhau.', 'PO_CONSOLIDATE_MIN_REQUESTS');
        }
        return prisma.$transaction(async tx => {
            const replay = await tx.purchaseOrderEvent.findUnique({ where: { requestId: input.requestId } });
            if (replay) {
                if (replay.type !== 'CONSOLIDATED_CREATED' || replay.actorId !== actor.id ||
                    replay.payloadHash !== hash(input)) {
                    throw new HttpError(409, 'requestId đã dùng cho nội dung khác.', 'PO_IDEMPOTENCY_CONFLICT');
                }
                return { order: await detail(tx, replay.purchaseOrderId), replayed: true, sourcePurchaseRequestIds: ids };
            }
            for (const id of ids) await lockRequest(tx, id);
            const requests = await tx.purchaseRequest.findMany({
                where: { id: { in: ids } },
                include: {
                    items: { include: { purchaseOrderItems: { select: { id: true } } } },
                    purchaseOrders: { select: { id: true, code: true } }
                }
            });
            if (requests.length !== ids.length) {
                throw new HttpError(404, 'Không tìm thấy một hoặc nhiều yêu cầu nhập hàng.', 'PO_REQUEST_NOT_FOUND');
            }
            if (requests.some(r => r.status !== 'APPROVED' || !r.approvedBy || !r.approvedAt)) {
                throw new HttpError(409, 'Chỉ được gộp các Purchase Request đã được ADMIN duyệt (APPROVED).', 'PO_REQUEST_NOT_APPROVED');
            }
            const priorConsolidated = await tx.purchaseOrderEvent.findMany({
                where: { type: 'CONSOLIDATED_CREATED' },
                select: { purchaseOrderId: true, details: true }
            });
            const consolidatedPrIds = new Set(
                priorConsolidated.flatMap(ev => {
                    const details = ev.details as { sourcePurchaseRequestIds?: unknown } | null;
                    return Array.isArray(details?.sourcePurchaseRequestIds) ? details.sourcePurchaseRequestIds.filter((x): x is string => typeof x === 'string') : [];
                })
            );
            if (requests.some(r => r.purchaseOrders.length > 0 || r.items.some(i => i.purchaseOrderItems.length > 0) || consolidatedPrIds.has(r.id))) {
                throw new HttpError(409, 'Một hoặc nhiều Purchase Request đã thuộc đơn mua (PO) khác.', 'PO_ALREADY_EXISTS');
            }
            const supplierId = requests[0]!.supplierId;
            if (!supplierId) {
                throw new HttpError(409, 'Yêu cầu nhập hàng chưa được gán nhà cung cấp.', 'PO_SUPPLIER_MISSING');
            }
            if (requests.some(r => r.supplierId !== supplierId)) {
                throw new HttpError(409, 'Các Purchase Request phải có cùng nhà cung cấp mới được gộp thành 1 PO.', 'PO_SUPPLIER_MISMATCH');
            }
            const ingredientIds = [...new Set(requests.flatMap(r => r.items.flatMap(i => i.ingredientId ? [i.ingredientId] : [])))];
            const supplier = await eligibleSupplier(tx, supplierId, ingredientIds);

            type ConsolidatedBucket = {
                key: string;
                ingredientId: string | null;
                productId: string | null;
                inventoryId: string | null;
                primaryItemId: string;
                sourceItemIds: string[];
                sourceRequestIds: string[];
                totalRemaining: number;
                unitPrice: Prisma.Decimal;
            };
            const buckets = new Map<string, ConsolidatedBucket>();
            for (const req of requests) {
                if (!req.items.length) {
                    throw new HttpError(409, 'Yêu cầu nhập hàng chưa có mặt hàng.', 'PO_ITEMS_MISSING');
                }
                for (const item of req.items) {
                    const remaining = item.quantity - item.quantityReceived;
                    if (remaining <= 0) {
                        throw new HttpError(409, 'Yêu cầu không còn số lượng cần đặt cho một hoặc nhiều mặt hàng.', 'PO_NO_REMAINING_QUANTITY');
                    }
                    if (!item.ingredientId && !item.productId && !item.inventoryId) {
                        throw new HttpError(409, 'Yêu cầu có dòng hàng chưa xác định được nguyên liệu hoặc sản phẩm.', 'PO_ITEM_REFERENCE_MISSING');
                    }
                    if (!item.unitPrice?.gt(0)) {
                        throw new HttpError(409, 'Thiếu đơn giá hợp lệ trong yêu cầu nguồn.', 'PO_PRICE_INVALID');
                    }
                    const key = item.ingredientId ? `ingredient:${item.ingredientId}` : `inventory:${item.inventoryId ?? item.productId}`;
                    const existing = buckets.get(key);
                    if (existing) {
                        if (!existing.unitPrice.eq(item.unitPrice)) {
                            throw new HttpError(409, 'Mặt hàng trùng giữa các PR có đơn giá khác nhau; không thể tự gộp.', 'PO_PRICE_CONFLICT');
                        }
                        existing.totalRemaining += remaining;
                        existing.sourceItemIds.push(item.id);
                        if (!existing.sourceRequestIds.includes(req.id)) existing.sourceRequestIds.push(req.id);
                    } else {
                        buckets.set(key, {
                            key,
                            ingredientId: item.ingredientId,
                            productId: item.productId,
                            inventoryId: item.inventoryId,
                            primaryItemId: item.id,
                            sourceItemIds: [item.id],
                            sourceRequestIds: [req.id],
                            totalRemaining: remaining,
                            unitPrice: item.unitPrice
                        });
                    }
                }
            }

            const poItems = await Promise.all([...buckets.values()].map(async bucket => {
                if (bucket.ingredientId) {
                    const mapping = supplier.ingredients.find(m => m.ingredientId === bucket.ingredientId)!;
                    const ingredient = await tx.ingredient.findUniqueOrThrow({ where: { id: bucket.ingredientId }, select: { name: true, baseUnit: true } });
                    const quantityOrdered = Math.max(bucket.totalRemaining, mapping.minOrderQuantity);
                    return {
                        purchaseRequestItemId: bucket.primaryItemId,
                        ingredientId: bucket.ingredientId,
                        quantityOrdered,
                        unit: mapping.purchaseUnit,
                        conversionToBase: mapping.conversionQuantity,
                        unitPrice: bucket.unitPrice,
                        name: ingredient.name,
                        baseUnit: ingredient.baseUnit,
                        productId: null as string | null,
                        inventoryId: null as string | null,
                        sourceItemIds: bucket.sourceItemIds,
                        sourceRequestIds: bucket.sourceRequestIds
                    };
                }
                const inventory = bucket.inventoryId ? await tx.inventory.findUnique({
                    where: { id: bucket.inventoryId },
                    include: { product: { select: { id: true, name: true, isActive: true, requiresRecipe: true, deletedAt: true, pendingDeleteUntil: true } } }
                }) : null;
                if (!inventory || (bucket.productId && bucket.productId !== inventory.productId)) {
                    throw new HttpError(409, 'Dòng sản phẩm chưa có liên kết kho đúng với yêu cầu đã duyệt.', 'PO_PRODUCT_INVENTORY_INVALID');
                }
                const product = inventory.product;
                const prefix = supplier.name + ' — ' + product.name + ': ';
                if (!product.isActive || product.requiresRecipe || product.deletedAt || product.pendingDeleteUntil) {
                    throw new HttpError(409, prefix + 'sản phẩm đóng gói không còn hoạt động hoặc đang chờ xóa.', 'PO_PRODUCT_UNAVAILABLE');
                }
                const mapping = await tx.supplierProduct.findUnique({
                    where: { supplierId_productId: { supplierId: supplier.id, productId: product.id } }
                });
                if (!mapping || !mapping.purchaseUnit?.trim() || !mapping.conversionQuantity || mapping.conversionQuantity <= 0 || !mapping.minOrderQuantity || mapping.minOrderQuantity <= 0) {
                    throw new HttpError(409, prefix + 'thiếu thông tin quy cách hoặc MOQ từ nhà cung cấp.', 'PO_SUPPLIER_LINK_MISSING');
                }
                const factor = mapping.conversionQuantity;
                const minQty = Math.max(bucket.totalRemaining, mapping.minOrderQuantity);
                const roundedUnits = Math.ceil(minQty / factor) * factor;
                const packPrice = bucket.unitPrice.mul(factor);
                return {
                    purchaseRequestItemId: bucket.primaryItemId,
                    ingredientId: null as string | null,
                    quantityOrdered: roundedUnits / factor,
                    unit: mapping.purchaseUnit.trim(),
                    conversionToBase: new Prisma.Decimal(factor),
                    unitPrice: packPrice,
                    name: product.name,
                    baseUnit: inventory.unit,
                    productId: product.id,
                    inventoryId: inventory.id,
                    sourceItemIds: bucket.sourceItemIds,
                    sourceRequestIds: bucket.sourceRequestIds
                };
            }));

            const po = await tx.purchaseOrder.create({
                data: {
                    code: 'PO-' + randomUUID(),
                    purchaseRequestId: requests[0]!.id,
                    supplierId: supplier.id,
                    supplierName: supplier.name,
                    recipientEmail: supplier.email,
                    currency: input.currency,
                    createdById: actor.id,
                    items: {
                        create: poItems.map(({ name, baseUnit, productId, inventoryId, sourceItemIds, sourceRequestIds, ...item }) => {
                            void name; void baseUnit; void productId; void inventoryId; void sourceItemIds; void sourceRequestIds;
                            return { ...item, currency: input.currency };
                        })
                    }
                }
            });

            await event(tx, po.id, input.requestId, 'CONSOLIDATED_CREATED', actor, input, {
                supplierId: supplier.id,
                primaryPurchaseRequestId: requests[0]!.id,
                sourcePurchaseRequestIds: ids,
                reason: input.reason ?? 'ADMIN gộp nhiều PR đã duyệt cùng nhà cung cấp thành 1 PO.',
                currency: input.currency,
                items: poItems.map(item => ({
                    purchaseRequestItemId: item.purchaseRequestItemId,
                    sourceItemIds: item.sourceItemIds,
                    sourceRequestIds: item.sourceRequestIds,
                    name: item.name,
                    ingredientId: item.ingredientId,
                    productId: item.productId,
                    quantityOrdered: item.quantityOrdered,
                    unit: item.unit,
                    unitPrice: item.unitPrice.toFixed(2)
                }))
            });

            return { order: await detail(tx, po.id), replayed: false, sourcePurchaseRequestIds: ids };
        }, { timeout: 20000 });
    },

    async dispatch(id: string, input: PoDispatchInput, actor: Actor) {
        onlyAdmin(actor);
        return orderTransaction(id, async (tx, order) => {
            const done = await tx.purchaseDispatchAttempt.findUnique({ where: { requestId: input.requestId } });
            if (done) {
                const audit = await tx.purchaseOrderEvent.findUnique({ where: { requestId: input.requestId } });
                if (done.purchaseOrderId !== id || done.mode !== input.mode ||
                    done.requestedById !== actor.id || audit?.payloadHash !== hash(input))
                    throw new HttpError(409, 'requestId đã được dùng khác nội dung.');
                return { order, replayed: true, externalDelivery: 'NOT_VERIFIED' };
            }
            if (!['CREATED', 'DISPATCH_UNKNOWN', 'SANDBOX_SENT'].includes(order.status))
                throw new HttpError(409, 'PO không ở trạng thái có thể chuẩn bị/gửi thử.');
            if (order.items.some(item => !item.ingredientId))
                throw new HttpError(409, 'Đơn mua sản phẩm đóng gói đã được hỗ trợ lập chứng từ; bước điều phối và nhận hàng chưa được nghiệm thu.', 'PO_PRODUCT_FULFILLMENT_UNSUPPORTED');
            if (order.dispatchAttempts.some(row => row.mode === 'SMTP'))
                throw new HttpError(409, 'PO đã có lần gửi SMTP; cần đối soát, không điều phối lại.');
            const preview = input.previewHash ? await orderEmailPreview(tx, order) : null;
            if (preview && preview.previewHash !== input.previewHash)
                throw new HttpError(409, 'Nội dung email PO đã thay đổi; hãy xem lại trước khi điều phối.');
            if (order.status === 'DISPATCH_UNKNOWN' && input.mode === 'UNKNOWN')
                throw new HttpError(409, 'UNKNOWN chưa xác minh; chặn gửi lại có khả năng trùng tới nhà cung cấp.');
            // Zero network calls. The user has not authorized contacting a supplier.
            const status = input.mode === 'SANDBOX' ? 'SANDBOX_SENT' : 'DISPATCH_UNKNOWN';
            const attemptNumber = order.dispatchAttempts.length + 1;
            const dispatchIdentity = hash({ poId: id, supplierId: order.supplierId,
                recipient: order.recipientEmail, items: order.items.map(i => ({
                    id: i.id, qty: i.quantityOrdered, price: i.unitPrice.toString()
                })) });
            const providerReference = input.mode === 'SANDBOX'
                ? 'no-network:' + dispatchIdentity.slice(0, 24) + ':' + attemptNumber : null;
            await tx.purchaseDispatchAttempt.create({ data: {
                requestId: input.requestId, purchaseOrderId: id, attemptNumber,
                dispatchIdentity, recipientSnapshot: order.recipientEmail, mode: input.mode,
                providerReference, providerStatus: input.mode === 'SANDBOX' ? 'SANDBOX_ACCEPTED' : 'UNKNOWN',
                requestedById: actor.id
            } });
            await event(tx, id, input.requestId, 'DISPATCH', actor, input,
                { adapter: 'NO_NETWORK_TEST_ONLY', outcome: input.mode === 'SANDBOX' ? 'SANDBOX_ACCEPTED' : 'UNKNOWN',
                    recipient: 'sandbox.invalid', reason: input.reason, realSupplierContacted: false,
                    dispatchIdentity, providerReference, attemptNumber,
                    ...(preview ? { previewHash: preview.previewHash } : {}) });
            await tx.purchaseOrder.update({ where: { id }, data: { status } });
            return { order: await detail(tx, id), replayed: false, externalDelivery: 'NOT_VERIFIED' };
        });
    },

    async confirm(id: string, input: PoDecisionInput, actor: Actor) {
        onlyAdmin(actor);
        return orderTransaction(id, async (tx, po) => {
            const replay = await tx.purchaseOrderEvent.findUnique({ where: { requestId: input.requestId } });
            if (replay) {
                if (replay.purchaseOrderId !== id || replay.type !== 'MANUAL_CONFIRM' ||
                    replay.actorId !== actor.id || replay.payloadHash !== hash(input))
                    throw new HttpError(409, 'requestId đã được dùng khác nội dung.');
                return { order: po, replayed: true,
                    externalConfirmation: 'ADMIN_ATTESTATION_NOT_INDEPENDENTLY_VERIFIED' };
            }
            if (!['CREATED', 'SANDBOX_SENT', 'DISPATCH_UNKNOWN', 'SMTP_SUBMITTED'].includes(po.status))
                throw new HttpError(409, 'Đơn mua đã được xác nhận, từ chối hoặc đã kết thúc.');
            const manual = po.status === 'CREATED' && input.source === 'ADMIN_ATTESTATION';
            if (!input.evidenceReference.trim() || !input.reason.trim())
                throw new HttpError(400, 'Cần ghi chú xác nhận đặt hàng.');
            if (!manual && (po.status !== 'SMTP_SUBMITTED' || !po.dispatchAttempts.some(attempt =>
                attempt.mode === 'SMTP' && attempt.providerStatus === 'SMTP_ACCEPTED')))
                throw new HttpError(409, 'Chưa xác nhận được email đặt hàng đã được máy chủ gửi thư tiếp nhận. Phải gửi email từ đơn mua trước khi xác nhận giao hàng.', 'PO_EMAIL_NOT_SENT');
            const evidence = await captureSupplierEvidence(tx, po, input, actor, 'CONFIRMED');
            await event(tx, id, input.requestId, 'MANUAL_CONFIRM', actor, input,
                { evidenceReference: input.evidenceReference, reason: input.reason, ...evidence });
            await tx.purchaseOrder.update({ where: { id }, data: {
                status: 'CONFIRMED', confirmedAt: new Date(), confirmedById: actor.id,
                confirmationSource: input.source, confirmationReference: input.evidenceReference
            } });
            await tx.purchaseRequest.update({ where: { id: po.purchaseRequestId },
                data: { status: 'SENT' } });
            return { order: await detail(tx, id), replayed: false,
                externalConfirmation: 'ADMIN_ATTESTATION_NOT_INDEPENDENTLY_VERIFIED' };
        });
    },

    async reject(id: string, input: PoDecisionInput, actor: Actor) {
        onlyAdmin(actor);
        return orderTransaction(id, async (tx, po) => {
            const replay = await tx.purchaseOrderEvent.findUnique({ where: { requestId: input.requestId } });
            if (replay) {
                if (replay.purchaseOrderId !== id || replay.type !== 'MANUAL_REJECT' ||
                    replay.payloadHash !== hash(input) || replay.actorId !== actor.id)
                    throw new HttpError(409, 'requestId đã được dùng khác nội dung.');
                return { order: po, replayed: true };
            }
            if (po.dispatchAttempts.some(row => row.mode === 'SMTP' && row.providerStatus === 'SUBMISSION_RESERVED'))
                throw new HttpError(409, 'Lần gửi SMTP chưa có kết quả; cần đối soát trước khi từ chối hoặc đặt lại.');
            if (!['CREATED', 'SANDBOX_SENT', 'DISPATCH_UNKNOWN', 'SMTP_SUBMITTED', 'CONFIRMED'].includes(po.status) ||
                po.items.some(i => i.quantityReceived > 0)) throw new HttpError(409, 'Không thể từ chối PO đã nhận hàng.');
            const evidence = await captureSupplierEvidence(tx, po, input, actor, 'REJECTED');
            await event(tx, id, input.requestId, 'MANUAL_REJECT', actor, input,
                { reason: input.reason, evidenceReference: input.evidenceReference, ...evidence });
            await tx.purchaseOrder.update({ where: { id }, data: {
                status: 'REJECTED', rejectionAt: new Date(), rejectionReason: input.reason
            } });
            await tx.purchaseRequest.update({ where: { id: po.purchaseRequestId },
                data: { status: 'APPROVED' } });
            return { order: await detail(tx, id), replayed: false };
        });
    },

    async selectSupplier(requestId: string, input: PoSelectSupplierInput, actor: Actor) {
        onlyAdmin(actor);
        return prisma.$transaction(async tx => {
            await lockRequest(tx, requestId);
            const r = await demand(tx, requestId);
            const orders = await tx.purchaseOrder.findMany({ where: { purchaseRequestId: requestId },
                orderBy: { createdAt: 'desc' } });
            const last = orders[0];
            if (!last || !['REJECTED', 'CANCELLED'].includes(last.status) ||
                r.status !== 'APPROVED') throw new HttpError(409, 'Chỉ đổi nhà cung cấp sau khi PO trước bị từ chối/hủy.');
            const old = await tx.purchaseOrderEvent.findUnique({ where: { requestId: input.requestId } });
            if (old) {
                if (old.purchaseOrderId !== last.id || old.type !== 'SUPPLIER_RESELECT' ||
                    old.payloadHash !== hash(input) || old.actorId !== actor.id)
                    throw new HttpError(409, 'requestId đã dùng với nội dung khác.');
                return { request: await demand(tx, requestId), replayed: true };
            }
            if (r.items.some(item => !item.ingredientId))
                throw new HttpError(409, 'Chưa hỗ trợ đổi nhà cung cấp sau phê duyệt cho yêu cầu sản phẩm đóng gói.', 'PO_PRODUCT_RESELECT_UNSUPPORTED');
            await eligibleSupplier(tx, input.supplierId, r.items.flatMap(i => i.ingredientId ? [i.ingredientId] : []));
            const supplier = await tx.supplier.findUniqueOrThrow({ where: { id: input.supplierId },
                include: { ingredients: true } });
            for (const item of r.items.filter(x => x.ingredientId)) {
                const mapping = supplier.ingredients.find(x => x.ingredientId === item.ingredientId);
                if (!mapping) throw new HttpError(409, 'Nhà cung cấp mới thiếu nguyên liệu.');
                const price = mapping.pricePerBaseUnit.mul(mapping.conversionQuantity).toDecimalPlaces(2);
                if (!price.equals(item.unitPrice ?? zero))
                    throw new HttpError(409, 'Giá nhà cung cấp khác cam kết; cần phê duyệt lại Purchase Request.');
            }
            await event(tx, last.id, input.requestId, 'SUPPLIER_RESELECT', actor, input,
                { originalSupplierId: r.supplierId, newSupplierId: supplier.id, reason: input.reason });
            return { request: await tx.purchaseRequest.update({ where: { id: requestId },
                data: { supplierId: supplier.id }, include: { supplier: true } }), replayed: false };
        }, { timeout: 20000 });
    },

    async cancel(id: string, input: PoCancelInput, actor: Actor) {
        onlyAdmin(actor);
        return orderTransaction(id, async (tx, po) => {
            const previous = await tx.purchaseOrderEvent.findUnique({ where: { requestId: input.requestId } });
            if (previous) {
                if (previous.purchaseOrderId !== id || previous.type !== 'CANCEL' ||
                    previous.actorId !== actor.id || previous.payloadHash !== hash(input))
                    throw new HttpError(409, 'requestId đã dùng với nội dung khác.');
                return { order: po, replayed: true };
            }
            if (['CANCELLED', 'REJECTED', 'RECEIVED'].includes(po.status))
                throw new HttpError(409, 'PO không thể hủy trong trạng thái hiện tại.');
            if (po.status !== 'CREATED')
                throw new HttpError(409, 'BLOCKED_POLICY: không được hủy PO đã điều phối hoặc xác nhận khi chưa có chính sách kết thúc cam kết được duyệt.');
            await event(tx, id, input.requestId, 'CANCEL', actor, input,
                { reason: input.reason, supplierEvidenceReference: input.supplierEvidenceReference ?? null,
                    receivedBeforeCancellation: po.items.map(i => ({ itemId: i.id,
                        received: i.quantityReceived, remainingCancelled: i.quantityOrdered - i.quantityReceived })) });
            await tx.purchaseOrder.update({ where: { id }, data: {
                status: 'CANCELLED', cancelledAt: new Date(), cancelledById: actor.id,
                cancellationReason: input.reason
            } });
            const allOrders = await tx.purchaseOrder.count({ where: {
                purchaseRequestId: po.purchaseRequestId, status: { notIn: ['CANCELLED', 'REJECTED'] } } });
            if (allOrders === 0) await tx.purchaseRequest.update({ where: { id: po.purchaseRequestId },
                data: { status: 'APPROVED' } });
            return { order: await detail(tx, id), replayed: false };
        });
    },

    async requestCancellation(id: string, input: PoCancelInput, actor: Actor) {
        onlyAdmin(actor);
        return orderTransaction(id, async (tx, po) => {
            const previous = await tx.purchaseOrderEvent.findUnique({ where: { requestId: input.requestId } });
            if (previous) {
                if (previous.purchaseOrderId !== id || previous.type !== 'CANCELLATION_REQUESTED' ||
                    previous.actorId !== actor.id || previous.payloadHash !== hash(input))
                    throw new HttpError(409, 'requestId đã dùng cho nội dung khác.');
                return { order: po, replayed: true, remainingCancellation: 'BLOCKED_POLICY' };
            }
            if (!['SANDBOX_SENT', 'DISPATCH_UNKNOWN', 'SMTP_SUBMITTED', 'CONFIRMED','PARTIALLY_RECEIVED'].includes(po.status))
                throw new HttpError(409, 'Chỉ giữ hủy PO đã điều phối, xác nhận hoặc nhận một phần.');
            await event(tx, id, input.requestId, 'CANCELLATION_REQUESTED', actor, input,
                { reason: input.reason, suppliedEvidenceReference: input.supplierEvidenceReference ?? null,
                    status: 'PENDING_POLICY_REVIEW',
                    existingAccepted: po.items.map(i => ({ itemId: i.id, receivedQty: i.quantityReceived,
                        outstandingQty: i.quantityOrdered - i.quantityReceived })) });
            await tx.purchaseOrder.update({ where: { id },
                data: { status: 'CANCELLATION_PENDING', cancellationReason: input.reason } });
            return { order: await detail(tx, id), replayed: false, remainingCancellation: 'BLOCKED_POLICY' };
        });
    },

    async recordCancellationResolution(id: string, input: PoCancelResolutionInput, actor: Actor) {
        onlyAdmin(actor);
        return orderTransaction(id, async (tx, po) => {
            const prior = await tx.purchaseOrderEvent.findUnique({ where: { requestId: input.requestId } });
            if (prior) {
                if (prior.purchaseOrderId !== id || prior.type !== 'CANCELLATION_RESOLUTION_EVIDENCE' ||
                    prior.actorId !== actor.id || prior.payloadHash !== hash(input))
                    throw new HttpError(409, 'requestId đã dùng cho chứng cứ khác.');
                return { order: po, replayed: true, finalCommitment: 'BLOCKED_POLICY' };
            }
            if (po.status !== 'CANCELLATION_PENDING')
                throw new HttpError(409, 'PO chưa yêu cầu giải quyết hủy.');
            if (input.decision === 'SUPPLIER_ACKNOWLEDGED' && !input.evidenceReference)
                throw new HttpError(409, 'Cần mã chứng từ cho lời xác nhận nhà cung cấp.');
            const observedAt = evidenceAt(po.createdAt, input);
            await event(tx, id, input.requestId, 'CANCELLATION_RESOLUTION_EVIDENCE', actor, input, {
                decision: input.decision, evidenceReference: input.evidenceReference ?? null,
                observedAt: observedAt.toISOString(), independentlyVerified: false,
                reason: input.reason, status: 'PENDING_POLICY_REVIEW',
                openItems: po.items.map(i => ({ itemId: i.id,
                    received: i.quantityReceived, outstanding: i.quantityOrdered - i.quantityReceived }))
            });
            return { order: await detail(tx, id), replayed: false, finalCommitment: 'BLOCKED_POLICY' };
        });
    },

    async requestOverdeliveryAmendment(id: string, input: PoOverdeliveryAmendmentInput, actor: Actor) {
        onlyAdmin(actor);
        return orderTransaction(id, async (tx, po) => {
            const old = await tx.purchaseOverdeliveryAmendment.findUnique({ where: { requestId: input.requestId } });
            if (old) {
                if (old.purchaseOrderId !== id || old.discrepancyId !== input.discrepancyId ||
                    old.requestedById !== actor.id || old.reason !== input.reason ||
                    !old.requestedExtraQuantity.equals(input.requestedExtraQuantity))
                    throw new HttpError(409, 'requestId đã sử dụng cho đề nghị sửa đổi khác.');
                return { amendment: old, replayed: true, excessAcceptance: 'BLOCKED_POLICY' };
            }
            const discrepancy = po.discrepancies.find(d => d.id === input.discrepancyId);
            if (!discrepancy || discrepancy.category !== 'OVER_DELIVERY' || discrepancy.status !== 'HELD' ||
                discrepancy.rejectedQuantity.lt(input.requestedExtraQuantity))
                throw new HttpError(409, 'Chỉ đề nghị phần giao vượt đang giữ, chưa được chấp nhận.');
            const previous = await tx.purchaseOverdeliveryAmendment.findUnique({
                where: { discrepancyId: discrepancy.id }
            });
            if (previous) throw new HttpError(409, 'Phần giao vượt đã có đề nghị sửa đổi; không duyệt trùng.');
            const amendment = await tx.purchaseOverdeliveryAmendment.create({ data: {
                requestId: input.requestId, purchaseOrderId: id, discrepancyId: discrepancy.id,
                requestedExtraQuantity: input.requestedExtraQuantity, reason: input.reason,
                requestedById: actor.id, status: 'PENDING_POLICY'
            } });
            return { amendment, replayed: false, excessAcceptance: 'BLOCKED_POLICY',
                authorizationRequired: 'Approved overdelivery tolerance and separate amendment authority' };
        });
    },

    async configureShelfLifeRule(input: PoShelfLifeRuleInput, actor: Actor) {
        onlyAdmin(actor);
        return prisma.$transaction(async tx => {
            const old = await tx.purchaseShelfLifeRule.findUnique({ where: { requestId: input.requestId } });
            if (old) {
                if (old.configuredById !== actor.id || old.ingredientId !== (input.ingredientId ?? null) ||
                    old.categoryId !== (input.categoryId ?? null) ||
                    old.minRemainingDays !== input.minRemainingDays || old.reason !== input.reason)
                    throw new HttpError(409, 'requestId đã dùng cho cấu hình hạn dùng khác.');
                return { rule: old, replayed: true, policyApproval: 'BLOCKED_POLICY' };
            }
            if (input.ingredientId && !await tx.ingredient.findUnique({ where: { id: input.ingredientId } }))
                throw new HttpError(404, 'Không tìm thấy nguyên liệu.');
            if (input.categoryId && !await tx.category.findFirst({
                where: { id: input.categoryId, kind: 'INGREDIENT' }
            })) throw new HttpError(404, 'Không tìm thấy danh mục nguyên liệu.');
            const rule = await tx.purchaseShelfLifeRule.create({ data: {
                requestId: input.requestId, ingredientId: input.ingredientId ?? null,
                categoryId: input.categoryId ?? null, minRemainingDays: input.minRemainingDays,
                reason: input.reason, configuredById: actor.id, status: 'DRAFT'
            } });
            return { rule, replayed: false, policyApproval: 'BLOCKED_POLICY' };
        });
    },

    async listShelfLifeRules(actor: Actor) {
        onlyAdmin(actor);
        return { rules: await prisma.purchaseShelfLifeRule.findMany({
            orderBy: { configuredAt: 'desc' }, take: 200
        }), approvedDefault: null, policyApproval: 'BLOCKED_POLICY' };
    },

    async aggregateIndependentDemand(input: PurchasingAggregationInput, actor: Actor) {
        onlyAdmin(actor);
        const ids = [...new Set(input.purchaseRequestIds)].sort();
        if (ids.length < 2 || ids.length !== input.purchaseRequestIds.length)
            throw new HttpError(400, 'Cần ít nhất hai Purchase Request nguồn khác nhau.');
        return prisma.$transaction(async tx => {
            for (const id of ids) await lockRequest(tx, id);
            const existing = await tx.purchaseDemandAggregation.findUnique({
                where: { requestId: input.requestId }, include: { members: true }
            });
            if (existing) {
                if (existing.approvedById !== actor.id || existing.reason !== input.reason ||
                    existing.members.map(m => m.purchaseRequestId).sort().join('|') !== ids.join('|'))
                    throw new HttpError(409, 'requestId đã dùng cho một nhóm khác.');
                if (existing.mergedRequestId)
                    return { aggregation: existing, replayed: true, purchaseRequestId: existing.mergedRequestId,
                        fulfillment: 'PENDING_APPROVAL' };
            }
            const requests = await tx.purchaseRequest.findMany({
                where: { id: { in: ids } }, include: { items: true, aggregationMember: true, aggregationResult: true,
                    agentProposal: true, purchaseOrders: { select: { id: true } } }
            });
            if (requests.length !== ids.length || requests.some(r =>
                r.status !== 'PENDING' || (r.aggregationMember !== null && r.aggregationMember.aggregationId !== existing?.id) || r.aggregationResult !== null ||
                r.purchaseOrders.length || !r.items.length || r.items.some(i => i.quantityReceived !== 0)))
                throw new HttpError(409, 'Chỉ nhóm các nguồn PENDING độc lập, chưa được nhóm trước đó.');
            if (existing && requests.some(r => r.aggregationMember?.aggregationId !== existing.id ||
                r.aggregationMember.sourceHash !== r.demandHash || r.aggregationMember.sourceKey !== r.demandSourceKey))
                throw new HttpError(409, 'PR nhóm cũ đã thay đổi; cần đối chiếu lại nguồn trước khi hợp nhất.');
            const supplierId = requests[0]!.supplierId;
            if (!supplierId || requests.some(r => r.supplierId !== supplierId))
                throw new HttpError(409, 'Chỉ tổng hợp PR đã gán cùng một nhà cung cấp.');
            const supplier = await eligibleSupplier(tx, supplierId,
                [...new Set(requests.flatMap(r => r.items.flatMap(i => i.ingredientId ? [i.ingredientId] : [])))]);
            const lines = new Map<string, { id: string; ingredientId: string | null; inventoryId: string | null;
                productId: string | null; quantity: number; unitPrice: Prisma.Decimal; sourceIds: string[] }>();
            for (const request of requests) for (const item of request.items) {
                if (!item.unitPrice?.gt(0) || item.quantity <= 0 ||
                    (!item.ingredientId && !item.inventoryId))
                    throw new HttpError(409, 'PR nguồn thiếu số lượng, mặt hàng hoặc đơn giá hợp lệ.');
                const key = item.ingredientId ? 'ingredient:' + item.ingredientId : 'inventory:' + item.inventoryId;
                const line = lines.get(key);
                if (line) {
                    if (!line.unitPrice.eq(item.unitPrice) || line.productId !== item.productId)
                        throw new HttpError(409, 'Mặt hàng trùng có đơn giá hoặc định danh khác nhau; cần đối chiếu PR nguồn.');
                    line.quantity += item.quantity;
                    line.sourceIds.push(item.id);
                    if (line.quantity > 2147483647) throw new HttpError(409, 'Số lượng tổng hợp vượt giới hạn.');
                } else {
                    lines.set(key, { id: randomUUID(), ingredientId: item.ingredientId, inventoryId: item.inventoryId,
                        productId: item.productId, quantity: item.quantity, unitPrice: item.unitPrice, sourceIds: [item.id] });
                }
                if (item.ingredientId && request.agentProposal) {
                    const prior = request.agentProposal.snapshot as Record<string, unknown>;
                    const mapping = supplier.ingredients.find(i => i.ingredientId === item.ingredientId)!;
                    const factor = String(prior.unitsPerPack);
                    if (prior.ingredientId !== item.ingredientId || prior.unit !== mapping.purchaseUnit ||
                        !/^\d+(\.\d+)?$/.test(factor) || !mapping.conversionQuantity.eq(factor))
                        throw new HttpError(409, 'Quy cách PR nguồn từ Agent chưa khớp với nhà cung cấp.');
                }
            }
            const snapshot = requests.map(r => ({
                id: r.id, source: r.demandSourceKey, hash: r.demandHash,
                items: r.items.map(i => ({ id: i.id, ingredientId: i.ingredientId, inventoryId: i.inventoryId,
                    productId: i.productId, quantity: i.quantity, unitPrice: i.unitPrice }))
            })).sort((a,b) => a.id.localeCompare(b.id));
            const total = [...lines.values()].reduce((sum, line) => sum.add(line.unitPrice.mul(line.quantity)), zero);
            if (total.gt('9999999999.99')) throw new HttpError(409, 'Giá trị PR tổng hợp vượt giới hạn.');
            const merged = await tx.purchaseRequest.create({ data: {
                requestNumber: 'PR-MERGED-' + randomUUID(), supplierId, status: 'PENDING',
                requestedBy: actor.id, notes: input.reason, totalAmount: total,
                demandSourceKey: 'aggregation:' + input.requestId, demandHash: hash(snapshot),
                items: { create: [...lines.values()].map(({ sourceIds, ...line }) => {
                    void sourceIds;
                    return line;
                }) }
            } });
            const prepared = await prepareOrder(tx, await demand(tx, merged.id));
            for (const item of prepared.poItems) {
                if (item.ingredientId) {
                    const mapping = supplier.ingredients.find(i => i.ingredientId === item.ingredientId)!;
                    if (item.quantityOrdered < mapping.minOrderQuantity ||
                        !item.unitPrice.eq(mapping.pricePerBaseUnit.mul(mapping.conversionQuantity).toDecimalPlaces(2)))
                        throw new HttpError(409, 'Số lượng hoặc đơn giá nguyên liệu tổng hợp không khớp điều kiện nhà cung cấp.');
                }
                await tx.purchaseRequestItem.update({ where: { id: item.purchaseRequestItemId },
                    data: { aggregationUnit: item.unit, aggregationConversionToBase: item.conversionToBase } });
            }
            for (const line of lines.values()) await tx.purchaseRequestItem.updateMany({
                where: { id: { in: line.sourceIds } }, data: { mergedIntoItemId: line.id }
            });
            const moved = await tx.purchaseRequest.updateMany({ where: { id: { in: ids }, status: 'PENDING' },
                data: { status: 'MERGED' } });
            if (moved.count !== ids.length) throw new HttpError(409, 'PR nguồn đã thay đổi đồng thời.');
            const aggregation = existing ? await tx.purchaseDemandAggregation.update({
                where: { id: existing.id }, data: { status: 'MERGED_PENDING_APPROVAL', mergedRequestId: merged.id,
                    sourceHash: hash(snapshot) }, include: { members: true }
            }) : await tx.purchaseDemandAggregation.create({ data: {
                requestId: input.requestId, sourceHash: hash(snapshot), reason: input.reason,
                approvedById: actor.id, status: 'MERGED_PENDING_APPROVAL', mergedRequestId: merged.id,
                members: { create: requests.map(r => ({
                    purchaseRequestId: r.id, sourceKey: r.demandSourceKey ?? r.id, sourceHash: r.demandHash ?? hash(snapshot.find(s => s.id === r.id))
                })) }
            }, include: { members: true } });
            return { aggregation, replayed: false, purchaseRequestId: merged.id, fulfillment: 'PENDING_APPROVAL' };
        }, { timeout: 20000 });
    },

    async receive(id: string, input: PoReceiptInput, actor: Actor) {
        // Only authorized STAFF/ADMIN may record accepted physical receipts.
        if (!['ADMIN', 'STAFF'].includes(actor.role)) throw new HttpError(403, 'Không đủ quyền nhận hàng.');
        const po = await prisma.purchaseOrder.findUnique({ where: { id }, include: { items: true } });
        if (!po) throw new HttpError(404, 'Không tìm thấy PO.');
        // Historical replay must reach the receipt's existing hash/actor check;
        // a newer draft must not change the outcome of an already committed receipt.
        const priorReceipt = await prisma.goodsReceipt.findUnique({
            where: { idempotencyKey: input.requestId }
        });
        if (!priorReceipt) {
            const ingredientIds = po.items.flatMap(i => i.ingredientId ? [i.ingredientId] : []);
            const ingredients = await prisma.ingredient.findMany({ where: { id: { in: ingredientIds } },
                select: { id: true, categoryId: true } });
            const categoryIds = ingredients.flatMap(i => i.categoryId ? [i.categoryId] : []);
            const rules = await prisma.purchaseShelfLifeRule.findMany({ where: { status: 'DRAFT',
                OR: [{ ingredientId: { in: ingredientIds } }, { categoryId: { in: categoryIds } }] },
                orderBy: { configuredAt: 'desc' } });
            for (const row of input.items) {
                const item = po.items.find(i => i.id === row.purchaseOrderItemId);
                const ing = ingredients.find(i => i.id === item?.ingredientId);
                if (!ing) continue;
                const rule = rules.find(r => r.ingredientId === ing.id) ??
                    rules.find(r => r.categoryId && r.categoryId === ing.categoryId);
                if (rule && row.batches.some(b => b.expirationDate &&
                    new Date(b.expirationDate).getTime() < Date.now() + rule.minRemainingDays * 86400000))
                    throw new HttpError(409,
                        'BLOCKED_POLICY: lô dưới ngưỡng hạn dùng DRAFT; cần giải quyết chứng cứ trước khi nhập.');
            }
        }
        const requestItems = input.items.map(item => {
            const found = po.items.find(x => x.id === item.purchaseOrderItemId);
            if (!found) throw new HttpError(409, 'Lô nhận không thuộc PO.');
            if (item.batches.reduce((n, b) => n + b.quantity, 0) !== item.receivedQuantity)
                throw new HttpError(400, 'Tổng số lượng theo lô không khớp số lượng nhận.');
            return {
                purchaseRequestItemId: found.purchaseRequestItemId, receivedQuantity: item.receivedQuantity,
                batches: item.batches.map(b => ({ batchCode: b.batchCode,
                    expirationDate: b.expirationDate, quantity: b.quantity }))
            };
        });
        if (new Set(requestItems.map(i => i.purchaseRequestItemId)).size !== requestItems.length)
            throw new HttpError(409, 'Một mặt hàng PO không được nhận trùng trong một phiếu.');
        const received = await purchaseService.receive(po.purchaseRequestId, {
            purchaseOrderId: po.id, idempotencyKey: input.requestId,
            supplierInvoiceNo: input.supplierInvoiceNo ?? null, note: input.note ?? null,
            items: requestItems
        }, actor.id);
        const current = await prisma.purchaseOrder.findUniqueOrThrow({ where: { id }, include });
        return { order: current, purchaseRequest: received.purchaseRequest,
            replayed: 'replayed' in received ? received.replayed : false,
            isStockSafe: received.isStockSafe };
    },

    async discrepancy(id: string, input: PoDiscrepancyInput, actor: Actor) {
        if (!['ADMIN', 'STAFF'].includes(actor.role)) throw new HttpError(403, 'Không đủ quyền kiểm tra hàng.');
        return orderTransaction(id, async (tx, po) => {
            const old = await tx.purchaseDeliveryDiscrepancy.findUnique({ where: { requestId: input.requestId } });
            if (old) {
                if (old.purchaseOrderId !== id || old.actorId !== actor.id ||
                    old.purchaseOrderItemId !== input.purchaseOrderItemId ||
                    old.reason !== input.reason || old.category !== input.category ||
                    old.observedQuantity.toString() !== String(input.observedQuantity) ||
                    old.acceptedQuantity.toString() !== String(input.acceptedQuantity) ||
                    old.rejectedQuantity.toString() !== String(input.rejectedQuantity) ||
                    old.observedIngredientId !== (input.observedIngredientId ?? null) ||
                    JSON.stringify(old.evidence ?? {}) !== JSON.stringify(input.evidence ?? {}))
                    throw new HttpError(409, 'requestId đã được dùng với bằng chứng khác.');
                return { discrepancy: old, replayed: true };
            }
            const item = po.items.find(i => i.id === input.purchaseOrderItemId);
            if (!item) throw new HttpError(404, 'Mặt hàng không thuộc PO.');
            if (!['CONFIRMED', 'PARTIALLY_RECEIVED'].includes(po.status))
                throw new HttpError(409, 'Chỉ kiểm tra chênh lệch của PO đang nhận hàng.');
            const remaining = item.quantityOrdered - item.quantityReceived;
            if (input.acceptedQuantity > remaining) throw new HttpError(409, 'Không tự chấp nhận hàng vượt số lượng PO còn lại.');
            if (input.category === 'OVER_DELIVERY' && input.observedQuantity <= remaining)
                throw new HttpError(409, 'Không có giao vượt số lượng còn lại.');
            if (input.category === 'WRONG_INGREDIENT' &&
                (!input.observedIngredientId || item.ingredientId === input.observedIngredientId))
                throw new HttpError(409, 'Phải ghi nhận nguyên liệu sai khác thực sự.');
            if (input.category === 'SHELF_LIFE' && input.acceptedQuantity > 0)
                throw new HttpError(409, 'BLOCKED_POLICY: chưa có ngưỡng hạn dùng được phê duyệt để chấp nhận.');
            if (input.category === 'DAMAGED' && input.acceptedQuantity > 0)
                throw new HttpError(409, 'Hàng hỏng phải bị giữ/từ chối trước khi nhập chính thức.');
            if (input.category === 'WRONG_INGREDIENT' && input.acceptedQuantity > 0)
                throw new HttpError(409, 'Không chấp nhận tự động nguyên liệu thay thế.');
            return { discrepancy: await tx.purchaseDeliveryDiscrepancy.create({ data: {
                requestId: input.requestId, purchaseOrderId: id, purchaseOrderItemId: item.id,
                expectedIngredientId: item.ingredientId, observedIngredientId: input.observedIngredientId ?? null,
                observedQuantity: input.observedQuantity, acceptedQuantity: input.acceptedQuantity,
                rejectedQuantity: input.rejectedQuantity, category: input.category,
                reason: input.reason, actorId: actor.id,
                evidence: (input.evidence ?? {}) as Prisma.InputJsonValue,
                status: 'HELD'
            } }), replayed: false };
        });
    },

    async returnToSupplier(id: string, input: PoReturnInput, actor: Actor) {
        onlyAdmin(actor);
        const po = await prisma.purchaseOrder.findUnique({ where: { id }, select: { purchaseRequestId: true } });
        if (!po) throw new HttpError(404, 'Không tìm thấy PO.');
        return prisma.$transaction(async tx => {
            await lockRequest(tx, po.purchaseRequestId);
            await lockOrder(tx, id);
            const current = await detail(tx, id);
            const existing = await tx.purchaseSupplierReturn.findUnique({ where: { requestId: input.requestId } });
            if (existing) {
                if (existing.purchaseOrderId !== id || existing.actorId !== actor.id ||
                    existing.goodsReceiptId !== input.goodsReceiptId || existing.batchId !== input.batchId ||
                    !existing.quantity.equals(input.quantity) || existing.reason !== input.reason)
                    throw new HttpError(409, 'requestId đã dùng cho lô/lượng trả khác.');
                return { supplierReturn: existing, replayed: true, supplierCredit: 'UNSETTLED' };
            }
            const receipt = await tx.goodsReceipt.findFirst({ where: {
                id: input.goodsReceiptId, purchaseOrderId: id, status: 'CONFIRMED'
            } });
            if (!receipt) throw new HttpError(409, 'Phiếu nhận hàng không thuộc PO hoặc chưa xác nhận.');
            const batchRef = await tx.ingredientBatch.findFirst({ where: {
                id: input.batchId, goodsReceiptId: receipt.id, supplierId: current.supplierId
            } });
            if (!batchRef) throw new HttpError(409, 'Lô trả không xuất phát từ đúng Goods Receipt và Supplier.');
            const ingredientId = batchRef.ingredientId;
            await tx.$queryRaw`SELECT "id" FROM "Ingredient" WHERE "id"=${ingredientId} FOR UPDATE`;
            const ingredient = await tx.ingredient.findUniqueOrThrow({ where: { id: ingredientId },
                include: { batches: true } });
            const batch = ingredient.batches.find(b => b.id === batchRef.id)!;
            const quantity = new Prisma.Decimal(input.quantity);
            const original = await tx.inventoryTransaction.findFirst({ where: {
                ingredientId, batchId: batch.id, type: 'IMPORT',
                referenceType: 'GoodsReceipt', referenceId: receipt.id
            } });
            if (!original || original.quantity.lt(quantity))
                throw new HttpError(409, 'Không tìm thấy IMPORT gốc hoặc lượng trả vượt lượng đã nhận.');
            if (batch.quantityRemaining.lt(quantity) || ingredient.quantity.lt(quantity))
                throw new HttpError(409, 'Hàng đã tiêu hao; không đủ vật tư thực tế để trả.');
            const eligibleAfter = ingredient.batches.reduce((n, b) =>
                isIngredientBatchUsable(b) ? n.add(b.id === batch.id ? b.quantityRemaining.sub(quantity) : b.quantityRemaining) : n, zero);
            if (eligibleAfter.lt(ingredient.reserved))
                throw new HttpError(409, 'Hàng đang giữ cho đơn bán; không được trả vượt phần chưa phân bổ.');
            const oldReturns = await tx.purchaseSupplierReturn.aggregate({ where: {
                goodsReceiptId: receipt.id, batchId: batch.id
            }, _sum: { quantity: true } });
            if ((oldReturns._sum.quantity ?? zero).add(quantity).gt(original.quantity))
                throw new HttpError(409, 'Tổng lượng trả vượt lượng nhập gốc.');
            const ledger = await tx.inventoryTransaction.create({ data: {
                ingredientId, batchId: batch.id, type: 'RETURN_OUT', quantity: quantity.neg(),
                unitCost: batch.unitCost, totalCost: quantity.neg().mul(batch.unitCost).toDecimalPlaces(2),
                referenceType: 'PurchaseSupplierReturn', referenceId: input.requestId,
                idempotencyKey: 'supplier-return:' + input.requestId, performedBy: actor.id,
                reason: input.reason
            } });
            await tx.ingredientBatch.update({ where: { id: batch.id },
                data: { quantityRemaining: { decrement: quantity } } });
            await tx.ingredient.update({ where: { id: ingredientId },
                data: { quantity: { decrement: quantity }, rowVersion: { increment: 1 } } });
            const row = await tx.purchaseSupplierReturn.create({ data: {
                requestId: input.requestId, purchaseOrderId: id,
                goodsReceiptId: receipt.id, batchId: batch.id, ingredientId, supplierId: current.supplierId,
                quantity, ledgerId: ledger.id, reason: input.reason, actorId: actor.id
            } });
            return { supplierReturn: row, replayed: false, supplierCredit: 'UNSETTLED' };
        }, { timeout: 20000 });
    },

    async reconcileInvoice(id: string, input: PoInvoiceInput, actor: Actor) {
        onlyAdmin(actor);
        return orderTransaction(id, async (tx, po) => {
            const old = await tx.purchaseInvoiceReconciliation.findUnique({ where: { requestId: input.requestId } });
            if (old) {
                if (old.purchaseOrderId !== id || old.actorId !== actor.id ||
                    old.invoiceNumber !== input.invoiceNumber || old.currency !== input.currency ||
                    JSON.stringify(old.invoiceItems) !== JSON.stringify(input.items))
                    throw new HttpError(409, 'requestId đã dùng cho hóa đơn khác.');
                return { reconciliation: old, replayed: true, financialApproval: 'NOT_GRANTED' };
            }
            const differences: Array<{ field: string; itemId?: string; expected: unknown; actual: unknown }> = [];
            if (input.currency !== po.currency) differences.push({ field: 'currency',
                expected: po.currency, actual: input.currency });
            if (input.items.length !== po.items.length) differences.push({ field: 'itemCount',
                expected: po.items.length, actual: input.items.length });
            const used = new Set<string>();
            for (const row of input.items) {
                if (used.has(row.purchaseOrderItemId)) throw new HttpError(409, 'Trùng mặt hàng hóa đơn.');
                used.add(row.purchaseOrderItemId);
                const item = po.items.find(i => i.id === row.purchaseOrderItemId);
                if (!item) throw new HttpError(409, 'Mặt hàng hóa đơn không thuộc PO.');
                for (const [field, expected, actual] of [
                    ['quantity', item.quantityReceived, row.quantity], ['unit', item.unit, row.unit],
                    ['price', item.unitPrice.toString(), String(row.unitPrice)],
                    ['ingredient', item.ingredientId, row.ingredientId ?? null]
                ] as Array<[string, unknown, unknown]>) {
                    if (String(expected) !== String(actual)) differences.push({
                        field, itemId: item.id, expected, actual
                    });
                }
                const expectedTotal = new Prisma.Decimal(row.quantity).mul(item.unitPrice).toDecimalPlaces(2);
                if (!expectedTotal.equals(row.total)) differences.push({
                    field: 'total', itemId: item.id, expected: expectedTotal.toString(), actual: row.total
                });
            }
            const status = differences.length ? 'DISPUTED' : 'MATCHED';
            const row = await tx.purchaseInvoiceReconciliation.create({ data: {
                requestId: input.requestId, purchaseOrderId: id,
                invoiceNumber: input.invoiceNumber, currency: input.currency,
                invoiceItems: input.items, differences: differences as Prisma.InputJsonValue, status, actorId: actor.id,
                note: input.note ?? null
            } });
            return { reconciliation: row, replayed: false, financialApproval: 'NOT_GRANTED' };
        });
    }
};
