import type { Response } from 'express';
import { sendError, sendSuccess } from '../../common/response';
import type { AuthenticatedRequest } from '../auth/auth.middleware';
import {
    assignShipmentCourier,
    createShipmentFromOrder,
    getMyAssignedShipments,
    getOrderTracking,
    getShipmentById,
    getShipments,
    settleCodShipments,
    transitionShipmentStatus
} from './shipment.service';
import {
    shipmentFiltersSchema,
    type AssignShipmentInput,
    type CodSettlementInput,
    type CreateShipmentInput,
    type TransitionShipmentInput
} from './shipment.validator';

export const storeShipment = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    if (!req.user) return sendError(res, 401, 'Authentication is required.');
    const shipment = await createShipmentFromOrder(req.body as CreateShipmentInput, req.user);
    sendSuccess(res, 201, 'Create shipment successfully.', { shipment });
};

export const assignShipmentHandler = async (
    req: AuthenticatedRequest,
    res: Response
): Promise<void> => {
    if (!req.user) return sendError(res, 401, 'Authentication is required.');
    const shipment = await assignShipmentCourier(
        req.params.id,
        req.body as AssignShipmentInput,
        req.user
    );
    sendSuccess(res, 200, 'Assign courier successfully.', { shipment });
};

export const listShipments = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const parsed = shipmentFiltersSchema.safeParse(req.query);
    if (!parsed.success) {
        return sendError(res, 400, parsed.error.issues[0]?.message ?? 'Invalid shipment filters.');
    }

    const shipments = await getShipments(parsed.data);
    sendSuccess(res, 200, 'Get shipments successfully.', { shipments });
};

export const findShipment = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const shipment = await getShipmentById(req.params.id);
    sendSuccess(res, 200, 'Get shipment successfully.', { shipment });
};

export const listMyShipments = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    if (!req.user) return sendError(res, 401, 'Authentication is required.');
    const parsed = shipmentFiltersSchema.safeParse(req.query);
    if (!parsed.success) {
        return sendError(res, 400, parsed.error.issues[0]?.message ?? 'Invalid shipment filters.');
    }

    const shipments = await getMyAssignedShipments(parsed.data, req.user);
    sendSuccess(res, 200, 'Get my shipments successfully.', { shipments });
};

export const transitionShipmentHandler = async (
    req: AuthenticatedRequest,
    res: Response
): Promise<void> => {
    if (!req.user) return sendError(res, 401, 'Authentication is required.');
    const result = await transitionShipmentStatus(
        req.params.id,
        req.body as TransitionShipmentInput,
        req.user
    );
    sendSuccess(res, 200, 'Transition shipment status successfully.', result);
};

export const getOrderTrackingHandler = async (
    req: AuthenticatedRequest,
    res: Response
): Promise<void> => {
    if (!req.user) return sendError(res, 401, 'Authentication is required.');
    const tracking = await getOrderTracking(req.params.id, req.user);
    sendSuccess(res, 200, 'Get order tracking successfully.', { tracking });
};

export const settleCodHandler = async (
    req: AuthenticatedRequest,
    res: Response
): Promise<void> => {
    if (!req.user) return sendError(res, 401, 'Authentication is required.');
    const settlement = await settleCodShipments(req.body as CodSettlementInput, req.user);
    sendSuccess(res, 200, 'COD settlement completed successfully.', { settlement });
};
