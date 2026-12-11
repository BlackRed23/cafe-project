import { Router } from 'express';
import { asyncHandler } from '../../common/async-handler';
import { authenticate, requireRole } from '../auth/auth.middleware';
import {
    getAnalyticsFinance,
    getAnalyticsInsights,
    getAnalyticsInventory,
    getAnalyticsOverview,
    getAnalyticsProducts,
    getAnalyticsTrends,
    getIngredientUsage,
    getLowStock,
    getProductMargins,
    getProfit,
    getRecentActivity,
    getRevenue,
    getStaffSummary,
    getSummary
} from './dashboard.controller';

const router = Router();
const adminOnly = [authenticate, requireRole(['ADMIN'])];
const canView = [authenticate, requireRole(['ADMIN', 'STAFF'])];

// Operational summary (STAFF + ADMIN)
router.get('/staff-summary', ...canView, asyncHandler(getStaffSummary));

// Legacy ADMIN endpoints (preserved for backward compatibility)
router.get('/summary', ...adminOnly, asyncHandler(getSummary));
router.get('/revenue', ...adminOnly, asyncHandler(getRevenue));
router.get('/profit', ...adminOnly, asyncHandler(getProfit));
router.get('/product-margins', ...adminOnly, asyncHandler(getProductMargins));
router.get('/ingredient-usage', ...adminOnly, asyncHandler(getIngredientUsage));
router.get('/low-stock', ...adminOnly, asyncHandler(getLowStock));
router.get('/recent-activity', ...adminOnly, asyncHandler(getRecentActivity));

// Business Data Analytics endpoints (ADMIN ONLY, strictly READ-ONLY)
router.get('/analytics/overview', ...adminOnly, asyncHandler(getAnalyticsOverview));
router.get('/analytics/finance', ...adminOnly, asyncHandler(getAnalyticsFinance));
router.get('/analytics/products', ...adminOnly, asyncHandler(getAnalyticsProducts));
router.get('/analytics/inventory', ...adminOnly, asyncHandler(getAnalyticsInventory));
router.get('/analytics/trends', ...adminOnly, asyncHandler(getAnalyticsTrends));
router.get('/analytics/insights', ...adminOnly, asyncHandler(getAnalyticsInsights));

export default router;
