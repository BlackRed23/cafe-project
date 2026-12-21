import type { ShipmentStatus } from "../../types/shipment.types";

export const getShipmentStatusTone = (status: ShipmentStatus): string => {
  switch (status) {
    case "DELIVERED":
      return "bg-emerald-50 text-emerald-700 border-emerald-200";
    case "IN_TRANSIT":
    case "PICKED_UP":
      return "bg-sky-50 text-sky-700 border-sky-200";
    case "ASSIGNED":
      return "bg-indigo-50 text-indigo-700 border-indigo-200";
    case "PENDING_ASSIGN":
      return "bg-amber-50 text-amber-700 border-amber-200";
    case "DELIVERY_FAILED":
    case "RETURNING":
      return "bg-orange-50 text-orange-700 border-orange-200";
    case "RETURNED":
    case "CANCELLED":
      return "bg-rose-50 text-rose-700 border-rose-200";
    default:
      return "bg-slate-50 text-slate-700 border-slate-200";
  }
};
