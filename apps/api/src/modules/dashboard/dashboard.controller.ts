import type { Response } from 'express';
import { errorMessage } from '../../common/error-fields';
import { HttpError } from '../../common/http-error';
import { sendError, sendSuccess } from '../../common/response';
import type { AuthenticatedRequest } from '../auth/auth.middleware';
import { dashboardService } from './dashboard.service';
import {
    parseDashboardAnalyticsQuery,
    parseLegacyDaysQuery
} from './dashboard.validator';

const handleControllerError = (res: Response, error: unknown, fallbackMessage: string) => {
    if (error instanceof HttpError) {
        sendError(res, error.statusCode, error.message);
        return;
    }
    sendError(res, 500, errorMessage(error) || fallbackMessage);
};

// =========================================================================
// LEGACY ENDPOINT HANDLERS (PRESERVED)
// =========================================================================

export const getStaffSummary = async (_req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
        const summary = await dashboardService.getStaffSummary();
        sendSuccess(res, 200, 'Get staff dashboard summary successfully.', summary);
    } catch (error) {
        handleControllerError(res, error, 'Unable to retrieve staff dashboard summary.');
    }
};

export const getSummary = async (_req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
        const summary = await dashboardService.getSummary();
        sendSuccess(res, 200, 'Get dashboard summary successfully.', summary);
    } catch (error) {
        handleControllerError(res, error, 'Unable to retrieve dashboard summary.');
    }
};

export const getRevenue = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
        const days = parseLegacyDaysQuery(req.query as Record<string, unknown>, 30);
        const revenue = await dashboardService.getRevenue(days);
        sendSuccess(res, 200, 'Get revenue analytics successfully.', revenue);
    } catch (error) {
        handleControllerError(res, error, 'Unable to retrieve revenue analytics.');
    }
};

export const getProfit = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
        const days = parseLegacyDaysQuery(req.query as Record<string, unknown>, 30);
        const profit = await dashboardService.getProfit(days);
        sendSuccess(res, 200, 'Lấy thống kê giá vốn và lợi nhuận gộp thành công.', profit);
    } catch (error) {
        handleControllerError(res, error, 'Không thể lấy thống kê lợi nhuận.');
    }
};

export const getProductMargins = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
        const days = parseLegacyDaysQuery(req.query as Record<string, unknown>, 30);
        const margins = await dashboardService.getProductMargins(days);
        sendSuccess(res, 200, 'Lấy thống kê biên lợi nhuận theo sản phẩm thành công.', margins);
    } catch (error) {
        handleControllerError(res, error, 'Không thể lấy thống kê biên lợi nhuận sản phẩm.');
    }
};

export const getIngredientUsage = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
        const days = parseLegacyDaysQuery(req.query as Record<string, unknown>, 30);
        const usage = await dashboardService.getIngredientUsage(days);
        sendSuccess(res, 200, 'Lấy thống kê tiêu hao nguyên liệu thành công.', usage);
    } catch (error) {
        handleControllerError(res, error, 'Không thể lấy thống kê tiêu hao nguyên liệu.');
    }
};

export const getLowStock = async (_req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
        const lowStock = await dashboardService.getLowStock();
        sendSuccess(res, 200, 'Get low stock products successfully.', lowStock);
    } catch (error) {
        handleControllerError(res, error, 'Unable to retrieve low stock list.');
    }
};

export const getRecentActivity = async (_req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
        const activities = await dashboardService.getRecentActivity();
        sendSuccess(res, 200, 'Get recent activities successfully.', activities);
    } catch (error) {
        handleControllerError(res, error, 'Unable to retrieve recent activities.');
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
