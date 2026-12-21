export type DeliveryChannel = "INTERNAL";

export type ShipmentStatus =
  | "PENDING_ASSIGN"
  | "ASSIGNED"
  | "PICKED_UP"
  | "IN_TRANSIT"
  | "DELIVERED"
  | "DELIVERY_FAILED"
  | "RETURNING"
  | "RETURNED"
  | "CANCELLED";

export const SHIPMENT_STATUSES: readonly ShipmentStatus[] = [
  "PENDING_ASSIGN",
  "ASSIGNED",
  "PICKED_UP",
  "IN_TRANSIT",
  "DELIVERED",
  "DELIVERY_FAILED",
  "RETURNING",
  "RETURNED",
  "CANCELLED",
] as const;

export const SHIPMENT_STATUS_LABELS: Record<ShipmentStatus, string> = {
  PENDING_ASSIGN: "Chờ gán shipper",
  ASSIGNED: "Đã gán shipper",
  PICKED_UP: "Đã lấy hàng",
  IN_TRANSIT: "Đang giao hàng",
  DELIVERED: "Đã giao thành công",
  DELIVERY_FAILED: "Giao thất bại",
  RETURNING: "Đang hoàn hàng",
  RETURNED: "Đã hoàn hàng",
  CANCELLED: "Đã hủy vận đơn",
};

export const SHIPMENT_TRANSITIONS: Record<ShipmentStatus, readonly ShipmentStatus[]> = {
  PENDING_ASSIGN: ["ASSIGNED", "CANCELLED"],
  ASSIGNED: ["PENDING_ASSIGN", "PICKED_UP", "CANCELLED"],
  PICKED_UP: ["IN_TRANSIT", "RETURNING"],
  IN_TRANSIT: ["DELIVERED", "DELIVERY_FAILED", "RETURNING"],
  DELIVERY_FAILED: ["ASSIGNED", "IN_TRANSIT", "RETURNING"],
  RETURNING: ["RETURNED"],
  DELIVERED: [],
  RETURNED: [],
  CANCELLED: [],
};

export interface ShipmentCourier {
  id: string;
  name: string;
  email: string;
  phone?: string | null;
  role: string;
}

export interface ShipmentOrderSummary {
  id: string;
  userId: string;
  status: string;
  totalAmount: number;
  adjustmentTotal: number;
  shippingFee: number;
  shippingName?: string | null;
  shippingPhone?: string | null;
  shippingAddress?: string | null;
  paymentMethod?: string | null;
  paymentStatus: string;
}

export interface ShipmentEvent {
  id: string;
  shipmentId: string;
  fromStatus: ShipmentStatus;
  toStatus: ShipmentStatus;
  actorId: string;
  reason?: string | null;
  payload: Record<string, unknown> | null;
  requestId: string;
  createdAt: string;
}

export interface Shipment {
  id: string;
  orderId: string;
  channel: DeliveryChannel;
  externalTrackingCode?: string | null;
  status: ShipmentStatus;
  assignedCourierId?: string | null;
  assignedCourier?: ShipmentCourier | null;
  codAmount: number;
  codCollectedAt?: string | null;
  codSettledAt?: string | null;
  pickupAt?: string | null;
  deliveredAt?: string | null;
  failedReason?: string | null;
  attemptCount: number;
  version: number;
  order?: ShipmentOrderSummary | null;
  events?: ShipmentEvent[];
  createdAt: string;
  updatedAt: string;
}

export interface ShipmentFilters {
  status?: ShipmentStatus | "";
  courierId?: string;
  codUnsettled?: boolean;
  codStatus?: "UNSETTLED" | "SETTLED" | "";
  date?: string;
  from?: string;
  to?: string;
}

export interface CreateShipmentPayload {
  orderId: string;
  assignedCourierId?: string;
  externalTrackingCode?: string | null;
  requestId?: string;
  note?: string;
}

export interface AssignShipmentPayload {
  courierId: string;
  expectedVersion: number;
  requestId?: string;
  reason?: string;
}

export interface TransitionShipmentPayload {
  toStatus: ShipmentStatus;
  requestId: string;
  expectedVersion: number;
  reason?: string;
  failedReason?: string;
  payload?: Record<string, unknown>;
}

export interface ShipmentReturnRefundSuggestion {
  paymentId?: string;
  orderId?: string;
  shipmentId?: string;
  amount?: number;
  refundId?: string;
  status?: string;
  message?: string;
  [key: string]: unknown;
}

export interface TransitionShipmentResult {
  shipment: Shipment;
  idempotentReplay: boolean;
  codPaymentUpdated: boolean;
  refundSuggestion: ShipmentReturnRefundSuggestion | null;
}

export interface CodSettlementPayload {
  courierId: string;
  shipmentIds: string[];
  requestId: string;
  expectedTotalAmount?: number | string;
  note?: string;
}

export interface CodSettlementResult {
  requestId: string;
  courierId: string;
  settledAt: string;
  shipmentCount: number;
  totalCodAmount: string;
  totalCodAmountNumber: number;
  shipmentIds: string[];
  shipments: Shipment[];
}

export interface OrderTrackingEvent {
  id: string;
  fromStatus: ShipmentStatus;
  toStatus: ShipmentStatus;
  reason?: string | null;
  createdAt: string;
}

export interface OrderTrackingShipment {
  id: string;
  channel: DeliveryChannel;
  externalTrackingCode?: string | null;
  status: ShipmentStatus;
  codAmount: number;
  codCollectedAt?: string | null;
  pickupAt?: string | null;
  deliveredAt?: string | null;
  failedReason?: string | null;
  attemptCount: number;
  courier?: {
    name: string;
    phone?: string | null;
  } | null;
  timeline: OrderTrackingEvent[];
  createdAt: string;
  updatedAt: string;
}

export interface OrderTracking {
  orderId: string;
  orderStatus: string;
  paymentMethod?: string | null;
  paymentStatus: string;
  shippingName?: string | null;
  shippingPhone?: string | null;
  shippingAddress?: string | null;
  currentShipment: OrderTrackingShipment | null;
  shipments: OrderTrackingShipment[];
}
