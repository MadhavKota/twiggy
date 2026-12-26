import type { OrderStatus } from "./schemas.js";

export const GST_RATE = 0.05;
export const HIGH_VALUE_THRESHOLD_INR = 2000;
export const URBAN_SPEED_KMH = 20;
export const PICKUP_BUFFER_MINS = 5;

export interface PricingLineItem {
  unit_price: number;
  quantity: number;
}

export interface PricingBreakdown {
  subtotal: number;
  gst_amount: number;
  total_amount: number;
  requires_high_value_ack: boolean;
}

export function calculatePricing(items: PricingLineItem[]): PricingBreakdown {
  const subtotal = items.reduce((sum, item) => sum + item.unit_price * item.quantity, 0);
  const gst_amount = Math.round(subtotal * GST_RATE);
  const total_amount = subtotal + gst_amount;
  const requires_high_value_ack = total_amount > HIGH_VALUE_THRESHOLD_INR;

  return {
    subtotal,
    gst_amount,
    total_amount,
    requires_high_value_ack,
  };
}

export function evaluateBudget(totalAmount: number, defaultBudget: number) {
  const difference = totalAmount - defaultBudget;
  const exceeds_budget = difference > 0;
  const budget_warning = exceeds_budget
    ? `Order total ₹${totalAmount} exceeds your default budget of ₹${defaultBudget} by ₹${difference}.`
    : null;

  return {
    default_budget: defaultBudget,
    exceeds_budget,
    difference,
    budget_warning,
  };
}

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

export function calculateHaversineKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const earthRadiusKm = 6371;
  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(earthRadiusKm * c * 100) / 100;
}

export function calculateTravelMins(distanceKm: number): number {
  return Math.ceil((distanceKm / URBAN_SPEED_KMH) * 60) + PICKUP_BUFFER_MINS;
}

export function calculateEtaMins(
  prepTimesMins: number[],
  userCoords: { lat: number; lng: number },
  restaurantCoords: { lat: number; lng: number },
): { distance_km: number; travel_mins: number; eta_mins: number } {
  const distance_km = calculateHaversineKm(
    userCoords.lat,
    userCoords.lng,
    restaurantCoords.lat,
    restaurantCoords.lng,
  );
  const travel_mins = calculateTravelMins(distance_km);
  const maxPrep = prepTimesMins.length > 0 ? Math.max(...prepTimesMins) : 0;
  return {
    distance_km,
    travel_mins,
    eta_mins: maxPrep + travel_mins,
  };
}

export const ORDER_LIFECYCLE_STAGES = [
  { status: "PLACED", label: "Order Placed", target_elapsed_secs: 0 },
  { status: "ACCEPTED", label: "Accepted by Restaurant", target_elapsed_secs: 15 },
  { status: "PREPARING", label: "Preparing Food", target_elapsed_secs: 35 },
  { status: "OUT_FOR_DELIVERY", label: "Out for Delivery", target_elapsed_secs: 65 },
  { status: "DELIVERED", label: "Delivered", target_elapsed_secs: 95 },
] as const;

export function computeOrderStatusFromElapsed(
  placedAt: Date,
  currentStatus: OrderStatus,
  now: Date = new Date(),
): OrderStatus {
  if (currentStatus === "CANCELLED") {
    return "CANCELLED";
  }
  const elapsedSecs = Math.max(0, (now.getTime() - placedAt.getTime()) / 1000);
  if (elapsedSecs >= 95) return "DELIVERED";
  if (elapsedSecs >= 65) return "OUT_FOR_DELIVERY";
  if (elapsedSecs >= 35) return "PREPARING";
  if (elapsedSecs >= 15) return "ACCEPTED";
  return "PLACED";
}

export function canCancelOrder(status: OrderStatus): boolean {
  return status === "PLACED" || status === "ACCEPTED";
}

export type OrderStageTimestamps = {
  accepted_at?: Date | null;
  preparing_at?: Date | null;
  out_for_delivery_at?: Date | null;
  delivered_at?: Date | null;
};

const STAGE_FIELD_BY_STATUS: Partial<
  Record<Exclude<OrderStatus, "PLACED" | "CANCELLED">, keyof OrderStageTimestamps>
> = {
  ACCEPTED: "accepted_at",
  PREPARING: "preparing_at",
  OUT_FOR_DELIVERY: "out_for_delivery_at",
  DELIVERED: "delivered_at",
};

const ORDER_STATUS_RANK: Record<OrderStatus, number> = {
  PLACED: 0,
  ACCEPTED: 1,
  PREPARING: 2,
  OUT_FOR_DELIVERY: 3,
  DELIVERED: 4,
  CANCELLED: -1,
};

/**
 * Computes deterministic lifecycle timestamps for every stage reached up to `status`,
 * preserving any timestamp already persisted on the order row.
 */
export function computeStageTimestamps(
  placedAt: Date,
  status: OrderStatus,
  existing: OrderStageTimestamps = {},
): Required<OrderStageTimestamps> {
  const rank = ORDER_STATUS_RANK[status];
  const result: Required<OrderStageTimestamps> = {
    accepted_at: existing.accepted_at ?? null,
    preparing_at: existing.preparing_at ?? null,
    out_for_delivery_at: existing.out_for_delivery_at ?? null,
    delivered_at: existing.delivered_at ?? null,
  };

  for (let idx = 1; idx < ORDER_LIFECYCLE_STAGES.length; idx++) {
    const stage = ORDER_LIFECYCLE_STAGES[idx]!;
    if (stage.status === "PLACED") continue;
    const field = STAGE_FIELD_BY_STATUS[stage.status];
    if (field && rank >= idx && !result[field]) {
      result[field] = new Date(placedAt.getTime() + stage.target_elapsed_secs * 1000);
    }
  }

  return result;
}

export function buildOrderTimeline(
  status: OrderStatus,
  placedAt?: Date,
  stageTimestamps?: OrderStageTimestamps,
) {
  const currentRank = ORDER_STATUS_RANK[status];
  const resolved =
    placedAt ? computeStageTimestamps(placedAt, status, stageTimestamps) : null;

  return ORDER_LIFECYCLE_STAGES.map((stage, idx) => {
    const reached = currentRank >= idx;
    let reached_at: string | null = null;
    if (reached) {
      if (stage.status === "PLACED") {
        reached_at = placedAt ? placedAt.toISOString() : null;
      } else if (resolved) {
        const field = STAGE_FIELD_BY_STATUS[stage.status];
        const ts = field ? resolved[field] : null;
        reached_at = ts ? ts.toISOString() : null;
      }
    }
    return {
      status: stage.status,
      label: stage.label,
      reached,
      target_elapsed_secs: stage.target_elapsed_secs,
      reached_at,
    };
  });
}

export function computeRemainingEtaMins(
  status: OrderStatus,
  totalEtaMins: number,
  placedAt: Date,
  now: Date = new Date(),
): number {
  if (status === "DELIVERED" || status === "CANCELLED") return 0;
  const elapsedSecs = Math.max(0, (now.getTime() - placedAt.getTime()) / 1000);
  // Scale the 95-second simulation window against totalEtaMins for intuitive live countdown
  const progress = Math.min(1, elapsedSecs / 95);
  return Math.max(1, Math.ceil(totalEtaMins * (1 - progress)));
}
