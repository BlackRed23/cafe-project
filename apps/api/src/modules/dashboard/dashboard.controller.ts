import type { Response } from 'express';
import { errorMessage } from '../../common/error-fields';
import { HttpError } from '../../common/http-error';
import { sendError, sendSuccess } from '../../common/response';
import type { AuthenticatedRequest } from '../auth/auth.middleware';
import { dashboardService } from './dashboard.service';
import { parseDashboardAnalyticsQuery } from './dashboard.validator';

const handleControllerError = (res: Response, error: unknown, fallbackMessage: string) => {
    if (error instanceof HttpError) {
        sendError(res, error.statusCode, error.message);
        return;
    }
    sendError(res, 500, errorMessage(error) || fallbackMessage);
};

export const getStaffSummary = async (_req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
        const summary = await dashboardService.getStaffSummary();
        sendSuccess(res, 200, 'Get staff dashboard summary successfully.', summary);
    } catch (error) {
        handleControllerError(res, error, 'Unable to retrieve staff dashboard summary.');
    }
};

// =========================================================================
// NEW BUSINESS DATA ANALYTICS HANDLERS (ADMIN ONLY, READ-ONLY)
// =========================================================================

export const getAnalyticsOverview = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
        const { period } = parseDashboardAnalyticsQuery(req.query as Record<string, unknown>);
        const data = await dashboardService.getAnalyticsOverview(period);
        sendSuccess(res, 200, 'Lấy dữ liệu tổng quan kinh doanh thành công.', data);
    } catch (error) {
        handleControllerError(res, error, 'Không thể tải dữ liệu tổng quan kinh doanh.');
    }
};

export const getAnalyticsFinance = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
        const { period } = parseDashboardAnalyticsQuery(req.query as Record<string, unknown>);
        const data = await dashboardService.getAnalyticsFinance(period);
        sendSuccess(res, 200, 'Lấy dữ liệu phân tích tài chính thành công.', data);
    } catch (error) {
        handleControllerError(res, error, 'Không thể tải dữ liệu phân tích tài chính.');
    }
};

export const getAnalyticsProducts = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
        const { period, productType } = parseDashboardAnalyticsQuery(
            req.query as Record<string, unknown>
        );
        const data = await dashboardService.getAnalyticsProducts(period, productType);
        sendSuccess(res, 200, 'Lấy dữ liệu phân tích sản phẩm thành công.', data);
    } catch (error) {
        handleControllerError(res, error, 'Không thể tải dữ liệu phân tích sản phẩm.');
    }
};

export const getAnalyticsInventory = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
        const { period } = parseDashboardAnalyticsQuery(req.query as Record<string, unknown>);
        const data = await dashboardService.getAnalyticsInventory(period);
        sendSuccess(res, 200, 'Lấy dữ liệu phân tích tồn kho thành công.', data);
    } catch (error) {
        handleControllerError(res, error, 'Không thể tải dữ liệu phân tích tồn kho.');
    }
};

export const getAnalyticsTrends = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
        const { period } = parseDashboardAnalyticsQuery(req.query as Record<string, unknown>);
        const data = await dashboardService.getAnalyticsTrends(period);
        sendSuccess(res, 200, 'Lấy dữ liệu xu hướng và dự báo thành công.', data);
    } catch (error) {
        handleControllerError(res, error, 'Không thể tải dữ liệu xu hướng và dự báo.');
    }
};

export const getAnalyticsInsights = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
        const { period } = parseDashboardAnalyticsQuery(req.query as Record<string, unknown>);
        const data = await dashboardService.getAnalyticsInsights(period);
        sendSuccess(res, 200, 'Lấy nhận định kinh doanh và chất lượng dữ liệu thành công.', data);
    } catch (error) {
        handleControllerError(res, error, 'Không thể tải nhận định kinh doanh.');
    }
};
