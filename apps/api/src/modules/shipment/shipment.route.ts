import { Router } from 'express';
import { asyncHandler } from '../../common/async-handler';
import { validateBody } from '../../common/validate';
import { authenticate, requireRole } from '../auth/auth.middleware';
import {
    assignShipmentHandler,
    findShipment,
    getOrderTrackingHandler,
    listMyShipments,
    listShipments,
    settleCodHandler,
    storeShipment,
    transitionShipmentHandler
} from './shipment.controller';
import {
    assignShipmentSchema,
    codSettlementSchema,
    createShipmentSchema,
    transitionShipmentSchema
} from './shipment.validator';

const router = Router();

router.post(
    '/',
    authenticate,
    requireRole(['ADMIN']),
    validateBody(createShipmentSchema),
    asyncHandler(storeShipment)
);
router.post(
    '/cod-settlement',
    authenticate,
    requireRole(['ADMIN']),
    validateBody(codSettlementSchema),
    asyncHandler(settleCodHandler)
);
router.post(
    '/:id/assign',
    authenticate,
    requireRole(['ADMIN']),
    validateBody(assignShipmentSchema),
    asyncHandler(assignShipmentHandler)
);
router.post(
    '/:id/transition',
    authenticate,
    requireRole(['STAFF', 'ADMIN']),
    validateBody(transitionShipmentSchema),
    asyncHandler(transitionShipmentHandler)
);
router.get('/', authenticate, requireRole(['ADMIN']), asyncHandler(listShipments));
router.get('/:id', authenticate, requireRole(['ADMIN']), asyncHandler(findShipment));

export const courierShipmentRoutes = Router();
courierShipmentRoutes.get(
    '/',
    authenticate,
    requireRole(['STAFF', 'ADMIN']),
    asyncHandler(listMyShipments)
);

export const orderTrackingRoutes = Router();
orderTrackingRoutes.get('/:id/tracking', authenticate, asyncHandler(getOrderTrackingHandler));

export default router;
