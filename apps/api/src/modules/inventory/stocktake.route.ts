import { Router, type NextFunction, type Response } from 'express';
import { UserRole } from '@cafe-project/database';
import { asyncHandler } from '../../common/async-handler';
import { sendError, sendSuccess } from '../../common/response';
import { validateBody } from '../../common/validate';
import { authMiddleware, roleMiddleware, type AuthenticatedRequest } from '../auth/auth.middleware';
import {
    stocktakeEntrySchema, stocktakeSubmitSchema, stocktakeDecisionSchema, stocktakeListSchema
} from './stocktake.validator';
import { recordBackendDenial } from '../auth/security-denial-audit';
import { stocktakeService, StocktakeScopeDenied } from './stocktake.service';

export const stocktakeRoutes = Router();
stocktakeRoutes.use(authMiddleware, roleMiddleware(UserRole.ADMIN, UserRole.STAFF));
stocktakeRoutes.get('/', asyncHandler(async (req: AuthenticatedRequest, res) => {
    const parsed = stocktakeListSchema.safeParse(req.query);
    if (!parsed.success) {
        sendError(res, 400, 'Bộ lọc danh sách kiểm kê không hợp lệ.');
        return;
    }
    sendSuccess(res, 200, 'Danh sách phiên kiểm kê.', await stocktakeService.list(parsed.data, req.user!));
}));
// Retired write path. Existing sessions remain accessible until resolved and archived.
stocktakeRoutes.post('/', (_req, res) => {
    sendError(res, 410, 'Không còn tạo phiên kiểm kê mới. Hãy sử dụng Kho hàng > Đối chiếu tồn kho.');
});
stocktakeRoutes.get('/:id', asyncHandler(async (req: AuthenticatedRequest, res) => {
    sendSuccess(res, 200, 'Phiên kiểm kê và dữ liệu kiểm đếm.', await stocktakeService.get(req.params.id!, req.user!));
}));
stocktakeRoutes.post('/:id/entries', validateBody(stocktakeEntrySchema), asyncHandler(async (req: AuthenticatedRequest, res) => {
    sendSuccess(res, 200, 'Đã lưu kết quả đếm có phiên bản.', await stocktakeService.save(req.params.id!, req.body, req.user!));
}));
stocktakeRoutes.post('/:id/submit', validateBody(stocktakeSubmitSchema), asyncHandler(async (req: AuthenticatedRequest, res) => {
    sendSuccess(res, 200, 'Đã nộp kiểm kê hoặc chuyển điều tra.', await stocktakeService.submit(req.params.id!, req.body, req.user!));
}));
stocktakeRoutes.post('/:id/approve', roleMiddleware(UserRole.ADMIN), validateBody(stocktakeSubmitSchema),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
        sendSuccess(res, 200, 'Đã xét duyệt kiểm kê.', await stocktakeService.approve(req.params.id!, req.body, req.user!));
    }));
stocktakeRoutes.post('/:id/reject', roleMiddleware(UserRole.ADMIN), validateBody(stocktakeDecisionSchema),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
        sendSuccess(res, 200, 'Đã từ chối kiểm kê và lưu lý do.', await stocktakeService.reject(req.params.id!, req.body, req.user!));
    }));
stocktakeRoutes.post('/:id/reopen', roleMiddleware(UserRole.ADMIN), validateBody(stocktakeDecisionSchema),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
        sendSuccess(res, 200, 'Đã yêu cầu kiểm kê lại và giữ lịch sử.', await stocktakeService.reopen(req.params.id!, req.body, req.user!));
    }));

stocktakeRoutes.use((error: unknown, req: AuthenticatedRequest, _res: Response, next: NextFunction) => {
    if (!(error instanceof StocktakeScopeDenied) || !req.user) return next(error);

    const forwardDenial = () => next(error);
    void recordBackendDenial(req, 'RESOURCE_SCOPE_DENIED', req.user.id).then(forwardDenial, forwardDenial);
});
