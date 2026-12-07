import { prisma, Prisma, readDemandForecastEvidence } from '@cafe-project/database';
import { HttpError } from '../../common/http-error';
import { assessLotEvidence } from './ingredient-demand-risk';

/** Management view only. Current stock and committed daily consumption are
 * read in one snapshot. No graph invocation, approval or purchase write. */
export async function readDemandAnalysis(kind: 'INGREDIENT' | 'PRODUCT', id: string) {
    const at = new Date();
    return prisma.$transaction(async tx => {
        let name: string, sku: string, unit: string, physical: number, reserved: number,
            threshold: number, eligible: number, lotTotal: number;
        let inventoryId: string | undefined;
        const warnings: string[] = [];
        if (kind === 'INGREDIENT') {
            const row = await tx.ingredient.findUnique({ where: { id }, include: { batches: true } });
            if (!row?.isActive || row.deletedAt) throw new HttpError(404, 'Nguyên liệu không còn hoạt động.');
            const lots = assessLotEvidence(row.batches, at);
            name = row.name; sku = row.sku; unit = row.baseUnit;
            physical = Number(row.quantity); reserved = Number(row.reserved);
            threshold = Number(row.minThreshold); eligible = lots.usableBase; lotTotal = lots.totalBase;
            if (lots.codes.includes('UNKNOWN_EXPIRY_LOT')) warnings.push('Có lô nguyên liệu chưa ghi hạn sử dụng. Cần kiểm tra trước khi quyết định nhập hàng.');
            if (lots.codes.includes('EXPIRED_STOCK_PRESENT')) warnings.push('Có lô nguyên liệu hết hạn, không tính vào tồn khả dụng.');
            if (lots.codes.includes('NON_AVAILABLE_LOT_PRESENT')) warnings.push('Có lô chưa đủ điều kiện sử dụng, không tính vào tồn khả dụng.');
            const pending = await tx.stocktakeEntry.count({ where: { ingredientId: id,
                stockCount: { status: { in: ['DRAFT', 'PENDING_APPROVAL', 'NEEDS_INVESTIGATION'] } } } });
            if (pending) warnings.push('Có phiên kiểm kê chưa hoàn tất; cần đối chiếu trước khi quyết định nhập.');
        } else {
            const row = await tx.inventory.findUnique({ where: { productId: id }, include: {
                product: { select: { name: true, sku: true, isActive: true, requiresRecipe: true, deletedAt: true, pendingDeleteUntil: true } },
                batches: true
            } });
            if (!row || row.product.requiresRecipe !== false || !row.product.isActive || row.product.deletedAt || row.product.pendingDeleteUntil)
                throw new HttpError(404, 'Không tìm thấy kho sản phẩm đóng gói đang hoạt động.');
            inventoryId = row.id; name = row.product.name; sku = row.product.sku; unit = row.unit;
            physical = row.quantity; reserved = row.reservedStock; threshold = row.minThreshold;
            lotTotal = row.batches.reduce((sum, b) => sum + b.quantity, 0);
            eligible = row.batches.filter(b => b.expirationDate > at).reduce((sum, b) => sum + b.quantity, 0);
            if (row.batches.some(b => b.quantity < 0)) throw new HttpError(409, 'Có lô sản phẩm có số lượng âm.');
            if (row.batches.some(b => b.expirationDate <= at && b.quantity > 0)) warnings.push('Có lô sản phẩm hết hạn, không tính vào tồn khả dụng.');
        }
        // Use the same lot eligibility as the read-only graph. Never mask
        // mismatched physical totals or reservations by reporting zero stock.
        const stockValid = [physical, reserved, threshold, eligible, lotTotal].every(n => Number.isFinite(n) && n >= 0) &&
            Math.abs(physical - lotTotal) <= 0.001 && reserved <= eligible;
        const available = stockValid ? Number((Math.min(physical, eligible) - reserved).toFixed(3)) : null;
        if (!stockValid) warnings.push('Số tồn tổng, số lượng các lô hoặc lượng giữ chỗ chưa khớp. Cần kiểm tra kho trước khi tính lượng thiếu.');
        if (threshold <= 0) warnings.push('Chưa thiết lập ngưỡng tồn tối thiểu dương để đề xuất bổ sung.');
        const scope = kind === 'INGREDIENT' ? { ingredientId: id } : { OR: [{ productId: id }, { inventoryId }] };
        const [history, requests, orders] = await Promise.all([
            readDemandForecastEvidence(tx, kind, id, at),
            tx.purchaseRequestItem.findMany({
                where: { ...scope, request: { status: { in: ['PENDING', 'APPROVED', 'SENT'] } } },
                select: { request: { select: { id: true, requestNumber: true, status: true, aiGenerated: true, notes: true } } },
                orderBy: { createdAt: 'desc' }, take: 101
            }),
            tx.purchaseOrderItem.findMany({
                where: { requestItem: scope, purchaseOrder: { status: { notIn: ['CANCELLED', 'REJECTED'] } } },
                select: { quantityOrdered: true, quantityReceived: true, conversionToBase: true,
                    purchaseOrder: { select: { status: true } } }
            })
        ]);
        // Confirmed inbound remains separate from stock; unconfirmed orders
        // are displayed separately and never deducted from the stock deficit.
        const inbound = orders.reduce((sum, line) => ['CONFIRMED', 'PARTIALLY_RECEIVED'].includes(line.purchaseOrder.status)
            ? sum.plus(new Prisma.Decimal(Math.max(0, line.quantityOrdered - line.quantityReceived)).mul(line.conversionToBase)) : sum, new Prisma.Decimal(0));
        const otherOpenOrders = orders.some(line => !['CONFIRMED', 'PARTIALLY_RECEIVED'].includes(line.purchaseOrder.status) &&
            line.quantityOrdered > line.quantityReceived);
        const { forecast, series } = history;
        return {
            kind, id, name, sku, unit, asOf: at.toISOString(),
            stock: { physical, reserved, available, threshold,
                shortage: available !== null && threshold > 0 ? Number(Math.max(0, threshold - available).toFixed(3)) : null },
            forecast, daily: series.slice(-30),
            coverageDays: available !== null && forecast.dailyRate !== null && forecast.dailyRate > 0
                ? Number((available / forecast.dailyRate).toFixed(3)) : null,
            inboundConfirmed: inbound.toNumber(), otherOpenOrders,
            requests: [...new Map(requests.slice(0, 100).map(row => [row.request.id, row.request])).values()],
            requestsTruncated: requests.length > 100, warnings
        };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 15000 });
}
