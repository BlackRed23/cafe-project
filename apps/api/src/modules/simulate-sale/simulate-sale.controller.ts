import type { Response } from 'express';
import { sendError, sendSuccess } from '../../common/response';
import type { AuthenticatedRequest } from '../auth/auth.middleware';
import { simulateSaleService } from './simulate-sale.service';
import type { SimulateSaleInput, RandomPreviewInput, RestoreBatchInput } from './simulate-sale.validator';

export const getSellableSimulateSaleProducts = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    if (!req.user) return sendError(res, 401, 'Authentication is required.');
    sendSuccess(res, 200, 'Đã tải sản phẩm đủ điều kiện bán.', await simulateSaleService.sellableProducts());
};

export const previewSimulateSale = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    if (!req.user) return sendError(res, 401, 'Authentication is required.');
    const result = await simulateSaleService.preview(req.body as RandomPreviewInput);
    sendSuccess(res, 200, 'Đã tạo kịch bản xem trước, chưa cập nhật kho.', result);
};

export const runSimulateSale = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    if (!req.user) return sendError(res, 401, 'Authentication is required.');
    const result = await simulateSaleService.run(req.body as SimulateSaleInput, req.user.id);

    console.log(`[SIMULATE SALE] scenario=${result.scenarioId} units=${result.totalQuantity}`);

    sendSuccess(res, 200, 'Simulate sale completed.', result);
};

export const restoreSimulateSale = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    if (!req.user) return sendError(res, 401, 'Authentication is required.');
    const result = await simulateSaleService.restore(req.params.transactionId, req.user.id);
    sendSuccess(res, 200, 'Simulation sale restored.', result);
};

export const restoreSimulateSaleBatch = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    if (!req.user) return sendError(res, 401, 'Authentication is required.');
    const result = await simulateSaleService.restoreBatch(req.body as RestoreBatchInput, req.user.id);
    sendSuccess(res, 200, 'Simulation sales batch restored.', result);
};

export const getPendingSimulateSaleRestore = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    if (!req.user) return sendError(res, 401, 'Authentication is required.');
    const result = await simulateSaleService.pendingRestore(req.user.id);
    sendSuccess(res, 200, 'Pending simulation restore fetched.', result);
};
