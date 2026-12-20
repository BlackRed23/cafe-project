import { apiClient, unwrapApiData, unwrapApiField, unwrapApiList } from "./client";
import type {
  AssignShipmentPayload,
  CodSettlementPayload,
  CodSettlementResult,
  CreateShipmentPayload,
  OrderTracking,
  Shipment,
  ShipmentFilters,
  TransitionShipmentPayload,
  TransitionShipmentResult,
} from "../types/shipment.types";

const normalizeFilters = (filters?: ShipmentFilters): Record<string, string> | undefined => {
  if (!filters) return undefined;
  const params: Record<string, string> = {};

  if (filters.status) params.status = filters.status;
  if (filters.courierId) params.courierId = filters.courierId;
  if (filters.codStatus) params.codStatus = filters.codStatus;
  if (typeof filters.codUnsettled === "boolean") {
    params.codUnsettled = filters.codUnsettled ? "true" : "false";
  }
  if (filters.date) params.date = filters.date;
  if (filters.from) params.from = filters.from;
  if (filters.to) params.to = filters.to;

  return Object.keys(params).length > 0 ? params : undefined;
};

export const createShipmentRequestId = (prefix = "ship"): string => {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
};

export const getShipmentErrorMessage = (error: unknown, fallback = "Thao tác vận đơn thất bại."): string => {
  if (error && typeof error === "object") {
    const friendly = (error as { friendlyMessage?: unknown }).friendlyMessage;
    if (typeof friendly === "string" && friendly.trim()) return friendly;
    const responseMessage = (error as { response?: { data?: { message?: unknown } } }).response?.data?.message;
    if (typeof responseMessage === "string" && responseMessage.trim()) return responseMessage;
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string" && message.trim()) return message;
  }
  return fallback;
};

export const shipmentsApi = {
  getShipments: async (filters?: ShipmentFilters): Promise<Shipment[]> => {
    const response = await apiClient.get("/shipments", {
      params: normalizeFilters(filters),
    });
    return unwrapApiList<Shipment>(response.data, "shipments");
  },

  getShipmentById: async (id: string): Promise<Shipment> => {
    const response = await apiClient.get(`/shipments/${id}`);
    return unwrapApiField<Shipment>(response.data, "shipment");
  },

  createShipment: async (payload: CreateShipmentPayload): Promise<Shipment> => {
    const response = await apiClient.post("/shipments", payload);
    return unwrapApiField<Shipment>(response.data, "shipment");
  },

  assignShipment: async (id: string, payload: AssignShipmentPayload): Promise<Shipment> => {
    const response = await apiClient.post(`/shipments/${id}/assign`, payload);
    return unwrapApiField<Shipment>(response.data, "shipment");
  },

  transitionShipment: async (
    id: string,
    payload: TransitionShipmentPayload,
  ): Promise<TransitionShipmentResult> => {
    const response = await apiClient.post(`/shipments/${id}/transition`, payload);
    return unwrapApiData<TransitionShipmentResult>(response.data);
  },

  settleCod: async (payload: CodSettlementPayload): Promise<CodSettlementResult> => {
    const response = await apiClient.post("/shipments/cod-settlement", payload);
    return unwrapApiField<CodSettlementResult>(response.data, "settlement");
  },

  getMyShipments: async (filters?: ShipmentFilters): Promise<Shipment[]> => {
    const response = await apiClient.get("/me/shipments", {
      params: normalizeFilters(filters),
    });
    return unwrapApiList<Shipment>(response.data, "shipments");
  },

  getOrderTracking: async (orderId: string): Promise<OrderTracking> => {
    const response = await apiClient.get(`/orders/${orderId}/tracking`);
    return unwrapApiField<OrderTracking>(response.data, "tracking");
  },
};
