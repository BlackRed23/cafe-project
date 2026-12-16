import { Router } from 'express';
import { asyncHandler } from '../../common/async-handler';
import { validateBody } from '../../common/validate';
import { authenticate, requireRole } from '../auth/auth.middleware';
import { getPendingSimulateSaleRestore, restoreSimulateSale, restoreSimulateSaleBatch, runSimulateSale, previewSimulateSale, getSellableSimulateSaleProducts } from './simulate-sale.controller';
import { simulateSaleSchema, randomPreviewSchema, restoreBatchSchema } from './simulate-sale.validator';

const router = Router();
router.get('/sellable-products', authenticate, requireRole(['ADMIN']), asyncHandler(getSellableSimulateSaleProducts));
router.get('/pending-restore', authenticate, requireRole(['ADMIN']), asyncHandler(getPendingSimulateSaleRestore));
router.post('/preview', authenticate, requireRole(['ADMIN']), validateBody(randomPreviewSchema), asyncHandler(previewSimulateSale));
router.post('/', authenticate, requireRole(['ADMIN']), validateBody(simulateSaleSchema), asyncHandler(runSimulateSale));
router.post('/restore-batch', authenticate, requireRole(['ADMIN']), validateBody(restoreBatchSchema), asyncHandler(restoreSimulateSaleBatch));
router.post('/:transactionId/restore', authenticate, requireRole(['ADMIN']), asyncHandler(restoreSimulateSale));

export default router;
