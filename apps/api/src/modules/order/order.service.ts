import { OrderStatus, PaymentMethod, PaymentStatus, TransactionStatus } from '@cafe-project/database';
import { HttpError } from '../../common/http-error';
import type { JwtUserPayload } from '../auth/auth.service';
import { getVietQRConfig, MANUAL_CONFIRMABLE_METHODS } from '../payment/payment.service';
import { orderRepository, type OrderRecord } from './order.repository';
import type {
    ConfirmPaymentInput,
    CreateOrderInput,
    OrderFiltersInput,
    OrderStatusInput
} from './order.validator';
import { createAgentLogViaAgentService } from '../agent/agent.client';

export type OrderDto = ReturnType<typeof toOrderDto>;

/** Current-state valid sales, bucketed by actual stock commitment; not immutable accounting revenue. */
export const getSalesHistory = async (input: { productId: string; from: string; to: string }) => {
    const from = new Date(input.from), to = new Date(input.to);
    if (!Number.isFinite(from.getTime()) || !Number.isFinite(to.getTime()) || from >= to || to.getTime() - from.getTime() > 90 * 86400000) {
        throw new HttpError(400, 'Sales history requires ordered interval up to 90 days.');
    }
    const rows = await orderRepository.findSalesHistory(input.productId, from, to);
    if (!rows) throw new HttpError(404, 'Product not found.');
    if (rows.length > 10000) throw new HttpError(409, 'Sales history read limit exceeded.', 'BLOCKED');
    const result = { productId: input.productId, from: from.toISOString(), to: to.toISOString(), soldQuantity: 0,
        includedItems: 0, excludedCancelledQuantity: 0, excludedRefundedQuantity: 0, excludedUnpaidQuantity: 0,
        excludedUncommittedQuantity: 0, missingCommittedAtItems: 0, complete: true,
        timeBasis: 'OrderItem.committedAt' as const, refundPolicy: 'EXCLUDE_ANY_REFUNDED_ORDER' as const };
    for (const row of rows) {
        if (!Number.isSafeInteger(row.quantity) || row.quantity <= 0) throw new HttpError(409, 'Invalid sales quantity.', 'BLOCKED');
        if (!row.committedAt) {
            // Cannot assign missing timestamps to requested range. Flag relevant valid candidates; never invent dates.
            if (row.order.status === 'COMPLETED' && row.order.paymentStatus === 'PAID' &&
                !row.order.payments.some(p => p.status === 'REFUNDED')) result.missingCommittedAtItems++;
            continue;
        }
        if (row.committedAt < from || row.committedAt >= to) continue;
        if (row.order.status === 'CANCELLED' || row.consumptionStatus === 'VOIDED') result.excludedCancelledQuantity += row.quantity;
        else if (row.order.paymentStatus === 'REFUNDED' || row.order.payments.some(p => p.status === 'REFUNDED')) result.excludedRefundedQuantity += row.quantity;
        else if (row.order.status !== 'COMPLETED' || row.consumptionStatus !== 'COMMITTED') result.excludedUncommittedQuantity += row.quantity;
        else if (row.order.paymentStatus !== 'PAID') result.excludedUnpaidQuantity += row.quantity;
        else { result.soldQuantity += row.quantity; result.includedItems++; }
    }
    result.complete = result.missingCommittedAtItems === 0;
    return result;
};

const toOrderDto = (order: OrderRecord, includeCost = false, staffId?: string) => {
    const latestPayment = order.payments?.[0] ?? null;

    const totalCogs = order.items.reduce((sum, item) => sum + Number(item.totalCost || 0), 0);
    const totalGrossProfit = order.items.reduce((sum, item) => sum + Number(item.grossProfit || 0), 0);

    const sanitizedPayment = latestPayment
        ? {
              id: latestPayment.id,
              orderId: latestPayment.orderId,
              method: latestPayment.method,
              merchantRef: latestPayment.merchantRef ?? null,
              providerTxnId: latestPayment.providerTxnId ?? null,
              attemptNo: latestPayment.attemptNo,
              amount: Number(latestPayment.amount),
              currency: latestPayment.currency,
              status: latestPayment.status,
              failureCode: latestPayment.failureCode ?? null,
              failureMessage: latestPayment.failureMessage ?? null,
              paidAt: latestPayment.paidAt ?? null,
              expiresAt: latestPayment.expiresAt ?? null,
              createdAt: latestPayment.createdAt,
              updatedAt: latestPayment.updatedAt
          }
        : null;

    return {
        id: order.id,
        userId: order.userId,
        customer: order.user,
        status: order.status,
        version: order.version ?? 0,
        adjustmentTotal: Number(order.adjustmentTotal ?? 0),
        adjustedPayable: Number(order.totalAmount) + Number(order.adjustmentTotal ?? 0),
        additionalAmountDue: Math.max(Number(order.adjustmentTotal ?? 0), 0),
        refundDue: Math.max(-Number(order.adjustmentTotal ?? 0), 0),
        canRemake: Boolean(staffId && !includeCost && order.operations?.some(op => op.kind === 'STATUS' &&
            op.status === 'APPLIED' && op.actorId === staffId && (op.payload as { to?: string } | null)?.to === 'PREPARING')),
        operations: (order.operations ?? []).filter(op => includeCost || (staffId &&
            (op.kind !== 'REMAKE' || op.actorId === staffId))),
        itemHistory: order.items.filter(item => includeCost || item.attemptType !== 'REMAKE' ||
            (staffId && order.operations?.some(op => op.actorId === staffId && op.kind === 'REMAKE' &&
                op.replacementItemId === item.id))).map(item => ({ id: item.id, productId: item.productId, recipeId: item.recipeId,
            recipeVersion: item.recipeVersion, price: Number(item.price), quantity: item.quantity,
            originalItemId: item.originalItemId, attemptType: item.attemptType, replacedAt: item.replacedAt,
            consumptionStatus: item.consumptionStatus })),
        displayStatus: order.status === OrderStatus.PROCESSING ? 'CONFIRMED' : order.status,
        totalAmount: Number(order.totalAmount),
        shippingFee: Number(order.shippingFee),
        shippingZone: order.shippingZone ?? null,
        paymentStatus: order.paymentStatus ?? PaymentStatus.PENDING,
        paymentMethod: order.paymentMethod ?? latestPayment?.method ?? null,
        payment: sanitizedPayment,
        shippingName: order.shippingName ?? null,
        shippingPhone: order.shippingPhone ?? null,
        shippingAddress: order.shippingAddress ?? null,
        note: order.note ?? null,
        stockDeductedAt: order.stockDeductedAt ?? null,
        ...(includeCost
            ? {
                  totalCogs,
                  grossProfit: totalGrossProfit
              }
            : {}),
        items: order.items.filter(item => item.consumptionStatus !== 'VOIDED' && !item.replacedAt && item.attemptType !== 'REMAKE').map((item) => {
            const toppingsSubtotal = (item.toppings ?? []).reduce(
                (sum, t) => sum + Number(t.price) * t.quantity,
                0
            );
            const subtotal = Number(item.price) * item.quantity + toppingsSubtotal;

            return {
                id: item.id,
                orderId: item.orderId,
                productId: item.productId,
                productName: item.product.name,
                productSku: item.product.sku,
                recipeId: item.recipeId ?? null,
                recipeVersion: item.recipeVersion ?? null,
                consumptionStatus: item.consumptionStatus,
                quantity: item.quantity,
                price: Number(item.price),
                unitPrice: Number(item.price),
                subtotal,
                ...(includeCost
                    ? {
                          ingredientCost: Number(item.ingredientCost || 0),
                          toppingCost: Number(item.toppingCost || 0),
                          totalCost: Number(item.totalCost || 0),
                          grossProfit: Number(item.grossProfit || 0)
                      }
                    : {}),
                toppings: (item.toppings ?? []).map((t) => ({
                    id: t.id,
                    toppingId: t.toppingId,
                    toppingName: t.topping?.name ?? '',
                    quantity: t.quantity,
                    price: Number(t.price),
                    ...(includeCost ? { costSnapshot: Number(t.costSnapshot || 0) } : {})
                })),
                product: {
                    id: item.product.id,
                    name: item.product.name,
                    sku: item.product.sku,
                    unit: item.product.servingUnit ?? 'hộp',
                    imageUrl: item.product.imageUrl ?? null
                }
            };
        }),
        createdAt: order.createdAt,
        updatedAt: order.updatedAt
    };
};

const ensureOrderExists = async (id: string): Promise<OrderRecord> => {
    const order = await orderRepository.findById(id);
    if (!order) throw new HttpError(404, 'Order not found.');
    return order;
};

const normalizeStatus = (status: OrderStatusInput['status']): OrderStatus => {
    if (status === 'CONFIRMED') return OrderStatus.PROCESSING;
    return status as OrderStatus;
};

const assertCanView = (order: OrderRecord, user: JwtUserPayload): void => {
    if (user.role === 'CUSTOMER' && order.userId !== user.id) throw new HttpError(403, 'Forbidden.');
};

const assertCanManuallyMarkPaid = (order: OrderRecord): void => {
    const latestPayment = order.payments?.[0] ?? null;
    const effectiveMethod = latestPayment?.method ?? order.paymentMethod ?? PaymentMethod.CASH;

    if (!MANUAL_CONFIRMABLE_METHODS.has(effectiveMethod)) {
        if (latestPayment?.status !== TransactionStatus.PAID && order.paymentStatus !== PaymentStatus.PAID) {
            throw new HttpError(
                409,
                'Đơn đang chờ cổng thanh toán xác nhận, không thể xác nhận thủ công.'
            );
        }
    }
};

const assertTransition = (order: OrderRecord, next: OrderStatus, paymentStatus?: PaymentStatus): void => {
    const current = order.status;

    if (current === next && paymentStatus) {
        return;
    }

    const allowed = new Set([
        `${OrderStatus.PENDING}->${OrderStatus.PROCESSING}`,
        `${OrderStatus.PROCESSING}->${OrderStatus.PREPARING}`,
        `${OrderStatus.PREPARING}->${OrderStatus.COMPLETED}`,
        `${OrderStatus.PENDING}->${OrderStatus.CANCELLED}`,
        `${OrderStatus.PROCESSING}->${OrderStatus.CANCELLED}`
    ]);

    if (allowed.has(`${current}->${next}`)) return;

    if (current === OrderStatus.PENDING && next === OrderStatus.COMPLETED) {
        throw new HttpError(400, 'Không thể hoàn tất đơn hàng vì đơn chưa được xác nhận.');
    }

    if (current === OrderStatus.CANCELLED && next === OrderStatus.PROCESSING) {
        throw new HttpError(400, 'Không thể xác nhận đơn hàng đã bị hủy.');
    }

    if (current === OrderStatus.COMPLETED && next === OrderStatus.CANCELLED) {
        throw new HttpError(400, 'Không thể hủy đơn hàng đã hoàn tất.');
    }

    if (current === OrderStatus.COMPLETED && next === OrderStatus.PENDING) {
        throw new HttpError(400, 'Không thể khôi phục đơn hàng đã hoàn tất.');
    }

    if (current === OrderStatus.CANCELLED) {
        throw new HttpError(400, 'Đơn hàng đã bị hủy. Không thể thực hiện thêm thao tác.');
    }

    if (current === OrderStatus.COMPLETED) {
        throw new HttpError(400, 'Đơn hàng đã hoàn tất. Không thể thay đổi trạng thái.');
    }

    throw new HttpError(400, 'Không thể cập nhật trạng thái đơn hàng ở bước hiện tại.');
};

const normalizeOrderError = (error: unknown, fallback: string): HttpError => {
    if (error instanceof HttpError) {
        return error;
    }

    const message = error instanceof Error ? error.message : fallback;
    const lower = message.toLowerCase();

    if (
        lower.includes('not enough inventory') ||
        lower.includes('inventory') ||
        lower.includes('stock') ||
        lower.includes('không đủ') ||
        lower.includes('tồn kho') ||
        lower.includes('nguyên liệu') ||
        lower.includes('vừa hết hàng')
    ) {
        return new HttpError(400, message.includes('nguyên liệu') ? message : 'Không đủ tồn kho để tạo/cập nhật đơn hàng, vui lòng giảm số lượng hoặc kiểm tra lại tồn kho khả dụng.');
    }

    if (
        lower.includes('product not found') ||
        lower.includes('không tìm thấy sản phẩm') ||
        lower.includes('inactive') ||
        lower.includes('not available')
    ) {
        return new HttpError(400, 'Sản phẩm không còn khả dụng, vui lòng cập nhật giỏ hàng.');
    }

    return new HttpError(400, fallback);
};

export const createOrder = async (userId: string, input: CreateOrderInput, includeCost = false): Promise<OrderDto> => {
    try {
        if (input.paymentMethod === PaymentMethod.VIET_QR) {
            const vietqrConfig = await getVietQRConfig();
            if (
                !vietqrConfig.enabled ||
                !vietqrConfig.bankName.trim() ||
                !vietqrConfig.accountNumber.trim() ||
                !vietqrConfig.accountName.trim()
            ) {
                throw new HttpError(
                    400,
                    'Phương thức thanh toán VietQR hiện chưa được bật hoặc chưa cấu hình đầy đủ.'
                );
            }
        }
        return toOrderDto(await orderRepository.create(userId, input), includeCost);
    } catch (error) {
        throw normalizeOrderError(error, 'Không thể tạo đơn hàng. Vui lòng kiểm tra lại thông tin đơn hàng.');
    }
};

export const getMyOrders = async (userId: string): Promise<OrderDto[]> => {
    return (await orderRepository.findByUser(userId)).map((o) => toOrderDto(o, false));
};

export const getAllOrders = async (filters: OrderFiltersInput, viewer?: JwtUserPayload): Promise<OrderDto[]> => {
    return (await orderRepository.findMany(filters)).map((o) => toOrderDto(o, viewer?.role === 'ADMIN', viewer?.role === 'STAFF' ? viewer.id : undefined));
};

export const getOrderById = async (id: string, user: JwtUserPayload): Promise<OrderDto> => {
    const order = await ensureOrderExists(id);
    assertCanView(order, user);
    const includeCost = user.role === 'ADMIN';
    return toOrderDto(order, includeCost, user.role === 'STAFF' ? user.id : undefined);
};

/**
 * BUG-1: Endpoint chuyên dụng xác nhận đã nhận tiền thủ công (CASH)
 */
export const confirmOrderPayment = async (
    id: string,
    input: ConfirmPaymentInput,
    userId: string, includeCost = false
): Promise<OrderDto> => {
    const order = await ensureOrderExists(id);

    if (order.status === OrderStatus.CANCELLED) {
        throw new HttpError(409, 'Không thể xác nhận thanh toán cho đơn hàng đã hủy.');
    }

    if (order.paymentStatus === PaymentStatus.PAID || order.payments.some((p) => p.status === TransactionStatus.PAID)) {
        throw new HttpError(409, 'Đơn hàng này đã được thanh toán.');
    }

    assertCanManuallyMarkPaid(order);

    const updatedOrder = await orderRepository.confirmManualPayment(order, userId, input.note, input.bankTxnRef);

    createAgentLogViaAgentService({
        action: 'PAYMENT_CONFIRMED_MANUAL',
        result: 'SUCCESS',
        reasoning: `Đã xác nhận thanh toán thủ công cho đơn hàng ${order.id}.`,
        input: {
            orderId: order.id,
            paymentMethod: order.paymentMethod,
            confirmedBy: userId,
            note: input.note ?? null
        }
    }).catch(() => {});

    return toOrderDto(updatedOrder, includeCost, userId);
};

export const updateOrderStatus = async (id: string, input: OrderStatusInput, userId: string, includeCost = false): Promise<OrderDto> => {
    const order = await ensureOrderExists(id);
    if (input.expectedVersion !== undefined && input.expectedVersion !== order.version) throw new HttpError(409, 'Order version changed.');
    const nextStatus = normalizeStatus(input.status);
    assertTransition(order, nextStatus, input.paymentStatus);
    if (nextStatus === OrderStatus.COMPLETED && order.items.some(item => item.consumptionStatus === 'PENDING' && !item.replacedAt)) {
        throw new HttpError(409, 'Prepare every active item before completing order.');
    }

    if (input.paymentStatus === PaymentStatus.PAID && order.paymentStatus !== PaymentStatus.PAID) {
        if (order.status === OrderStatus.CANCELLED || nextStatus === OrderStatus.CANCELLED) {
            throw new HttpError(409, 'Không thể xác nhận thanh toán cho đơn hàng đã hủy.');
        }
        assertCanManuallyMarkPaid(order);
    }

    try {
        const updatedOrder = await orderRepository.updateStatus(order, nextStatus, userId, input.paymentStatus);

        if (nextStatus === OrderStatus.COMPLETED && !order.stockDeductedAt) {
            const productIds = updatedOrder.items.map((item) => item.productId);
            createAgentLogViaAgentService({
                action: 'ORDER_COMPLETED',
                result: 'SUCCESS',
                reasoning: `Đơn hàng ${updatedOrder.id.slice(-6)} đã hoàn thành.`,
                input: {
                    orderId: updatedOrder.id,
                    orderNumber: updatedOrder.id,
                    productIds: productIds,
                    triggerType: 'ORDER_COMPLETED'
                },
                output: {
                    description: `Đơn hàng ${updatedOrder.id.slice(-6)} đã hoàn thành.`
                },
                creator: userId ? { connect: { id: userId } } : undefined
            }).catch(console.error);

        }

        return toOrderDto(updatedOrder, includeCost, userId);
    } catch (error) {
        throw normalizeOrderError(error, 'Không thể cập nhật trạng thái đơn hàng.');
    }
};

/**
 * BUG-6 (Mở rộng): Tự động hủy các đơn hàng Online (VNPAY) quá hạn chưa thanh toán
 * và hoàn trả tồn kho giữ chỗ (Ingredient.reserved / Inventory.reservedStock).
 */
export const resolveUnpaidOnlineOrderCancelMinutes = (rawEnvValue?: string): number => {
    const parsed = Number(rawEnvValue ?? process.env.UNPAID_ONLINE_ORDER_CANCEL_MINUTES ?? 120);
    if (!Number.isFinite(parsed) || parsed < 15) {
        return 120;
    }
    return Math.floor(parsed);
};

export const autoCancelStaleUnpaidOnlineOrders = async (
    now: Date = new Date(),
    overrideMinutes?: number
): Promise<{ cancelledCount: number; failedCount: number; cancelledOrderIds: string[] }> => {
    const cancelMinutes = overrideMinutes ?? resolveUnpaidOnlineOrderCancelMinutes();
    const cutoffDate = new Date(now.getTime() - cancelMinutes * 60 * 1000);
    const staleOrders = await orderRepository.findStaleUnpaidOnlineOrders(cutoffDate, now);

    let cancelledCount = 0;
    let failedCount = 0;
    const cancelledOrderIds: string[] = [];

    for (const order of staleOrders) {
        try {
            await orderRepository.updateStatus(order, OrderStatus.CANCELLED, null, PaymentStatus.FAILED);
            cancelledCount++;
            cancelledOrderIds.push(order.id);

            createAgentLogViaAgentService({
                action: 'ORDER_AUTO_CANCELLED_UNPAID',
                result: 'SUCCESS',
                reasoning: `Đơn hàng online ${order.id} (${order.paymentMethod}) đã tự động hủy sau ${cancelMinutes} phút chưa thanh toán và hoàn trả tồn kho giữ chỗ.`,
                input: {
                    orderId: order.id,
                    paymentMethod: order.paymentMethod,
                    createdAt: order.createdAt.toISOString(),
                    cancelMinutes
                }
            }).catch(() => {});
        } catch (error) {
            failedCount++;
            console.error(`[ORDER][CRON] Không thể tự động hủy đơn quá hạn ${order.id}: ${error instanceof Error ? error.message : error}`);
        }
    }

    return { cancelledCount, failedCount, cancelledOrderIds };
};
