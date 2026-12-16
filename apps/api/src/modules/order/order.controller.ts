import type { Response } from 'express';
import { sendError, sendSuccess } from '../../common/response';
import { submissionOrderId } from './order-submission';
import { HttpError } from '../../common/http-error';
import type { AuthenticatedRequest } from '../auth/auth.middleware';
import {
    confirmOrderPayment,
    createOrder,
    getAllOrders,
    getMyOrders,
    getOrderById,
    updateOrderStatus
} from './order.service';
import type {
    ConfirmPaymentInput,
    CreateOrderInput,
    OrderFiltersInput,
    OrderStatusInput
} from './order.validator';

export const storeOrder = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    if (!req.user) return sendError(res, 401, 'Authentication is required.');
    const order = await createOrder(req.user.id, req.body as CreateOrderInput);
    
    console.log(`\n==================================================`);
    console.log(`🛒 [TẠO ĐƠN HÀNG THÀNH CÔNG]`);
    console.log(`   - Mã đơn hàng : ${order.id}`);
    console.log(`   - Khách hàng   : ${req.user.email}`);
    console.log(`   - Tổng tiền    : ${order.totalAmount ? Number(order.totalAmount).toLocaleString('vi-VN') : 0}đ`);
    console.log(`   - Món đã chọn  : ${order.items?.length || 0} sản phẩm`);
    console.log(`==================================================\n`);

    sendSuccess(res, 201, 'Create order successfully.', { order });
};

export const listMyOrders = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    if (!req.user) return sendError(res, 401, 'Authentication is required.');
    const orders = await getMyOrders(req.user.id);
    sendSuccess(res, 200, 'Get my orders successfully.', { orders });
};

export const findOrder = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    if (!req.user) return sendError(res, 401, 'Authentication is required.');
    const order = await getOrderById(req.params.id, req.user);
    sendSuccess(res, 200, 'Get order successfully.', { order });
};

export const findOrderByRequest = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    if (!req.user) return sendError(res, 401, 'Authentication is required.');
    const requestId = req.params.requestId;
    if (!requestId || requestId.length > 128 || requestId !== requestId.trim()) {
        throw new HttpError(400, 'Invalid requestId.');
    }
    const order = await getOrderById(submissionOrderId(req.user.id, requestId), req.user);
    sendSuccess(res, 200, 'Get submission order successfully.', { order });
};

export const listOrders = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const orders = await getAllOrders(req.query as OrderFiltersInput, req.user);
    sendSuccess(res, 200, 'Get orders successfully.', { orders });
};

export const patchOrderStatus = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    if (!req.user) return sendError(res, 401, 'Authentication is required.');
    const order = await updateOrderStatus(req.params.id, req.body as OrderStatusInput, req.user.id, req.user.role === 'ADMIN');

    console.log(`\n📦 [CẬP NHẬT TRẠNG THÁI ĐƠN HÀNG] ID: ${order.id} | Trạng thái mới: ${order.status}\n`);

    sendSuccess(res, 200, 'Update order status successfully.', { order });
};

export const confirmOrderPaymentHandler = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    if (!req.user) return sendError(res, 401, 'Authentication is required.');
    const order = await confirmOrderPayment(req.params.id, req.body as ConfirmPaymentInput, req.user.id, req.user.role === 'ADMIN');
    sendSuccess(res, 200, 'Đã xác nhận thanh toán thành công.', { order });
};
