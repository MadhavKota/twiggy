import { and, eq, ne, notInArray } from "drizzle-orm";
import {
  buildOrderTimeline,
  computeOrderStatusFromElapsed,
  computeRemainingEtaMins,
  computeStageTimestamps,
  type OrderDTO,
  type OrderStatus,
} from "@twiggy/shared";
import { getDb, type TwiggyDb } from "../db/client.js";
import { orders, type OrderRow } from "../db/schema.js";

export function toOrderDTO(row: OrderRow, now: Date = new Date()): OrderDTO {
  const status = computeOrderStatusFromElapsed(row.placed_at, row.status, now);
  const stageTimestamps = computeStageTimestamps(row.placed_at, status, {
    accepted_at: row.accepted_at,
    preparing_at: row.preparing_at,
    out_for_delivery_at: row.out_for_delivery_at,
    delivered_at: row.delivered_at,
  });

  return {
    id: row.id,
    restaurant_id: row.restaurant_id,
    restaurant_name: row.restaurant_name,
    delivery_address: row.delivery_address,
    confirmation_id: row.confirmation_id,
    items_snapshot: row.items_snapshot,
    subtotal: row.subtotal,
    gst_amount: row.gst_amount,
    total_amount: row.total_amount,
    eta_mins: row.eta_mins,
    remaining_eta_mins: computeRemainingEtaMins(status, row.eta_mins, row.placed_at, now),
    status,
    delivery_instructions: row.delivery_instructions ?? null,
    cancellation_reason: row.cancellation_reason ?? null,
    cancelled_at: row.cancelled_at ? row.cancelled_at.toISOString() : null,
    placed_at: row.placed_at.toISOString(),
    accepted_at: stageTimestamps.accepted_at ? stageTimestamps.accepted_at.toISOString() : null,
    preparing_at: stageTimestamps.preparing_at ? stageTimestamps.preparing_at.toISOString() : null,
    out_for_delivery_at: stageTimestamps.out_for_delivery_at
      ? stageTimestamps.out_for_delivery_at.toISOString()
      : null,
    delivered_at: stageTimestamps.delivered_at ? stageTimestamps.delivered_at.toISOString() : null,
    updated_at: row.updated_at.toISOString(),
    timeline: buildOrderTimeline(status, row.placed_at, stageTimestamps),
  };
}

/**
 * Stateless timestamp-driven status sync.
 * Advances DB status, per-stage timestamps & updated_at whenever elapsed time pushes the order forward.
 * Guards against overwriting CANCELLED rows or racing with concurrent status updates.
 */
export async function syncOrderStatus(
  row: OrderRow,
  dbOrTx: Pick<TwiggyDb, "update" | "select"> = getDb(),
  now: Date = new Date(),
): Promise<{ row: OrderRow; dto: OrderDTO; transitioned: boolean; previousStatus: OrderStatus }> {
  const previousStatus = row.status;
  const computedStatus = computeOrderStatusFromElapsed(row.placed_at, previousStatus, now);

  if (computedStatus !== previousStatus && previousStatus !== "CANCELLED") {
    const stageTimestamps = computeStageTimestamps(row.placed_at, computedStatus, {
      accepted_at: row.accepted_at,
      preparing_at: row.preparing_at,
      out_for_delivery_at: row.out_for_delivery_at,
      delivered_at: row.delivered_at,
    });

    const [updated] = await dbOrTx
      .update(orders)
      .set({
        status: computedStatus,
        accepted_at: stageTimestamps.accepted_at,
        preparing_at: stageTimestamps.preparing_at,
        out_for_delivery_at: stageTimestamps.out_for_delivery_at,
        delivered_at: stageTimestamps.delivered_at,
        updated_at: now,
      })
      .where(
        and(
          eq(orders.id, row.id),
          eq(orders.status, previousStatus),
          ne(orders.status, "CANCELLED"),
        ),
      )
      .returning();

    if (updated) {
      return {
        row: updated,
        dto: toOrderDTO(updated, now),
        transitioned: true,
        previousStatus,
      };
    }

    // Another writer either cancelled or already advanced the row; read authoritative state.
    const [latest] = await dbOrTx
      .select()
      .from(orders)
      .where(eq(orders.id, row.id))
      .limit(1);

    const authoritative = latest ?? row;
    return {
      row: authoritative,
      dto: toOrderDTO(authoritative, now),
      transitioned: false,
      previousStatus: authoritative.status,
    };
  }

  return {
    row,
    dto: toOrderDTO(row, now),
    transitioned: false,
    previousStatus,
  };
}

/**
 * Lightweight background sweep so active orders advance and persist intermediate
 * stage timestamps in Postgres even when no API/SSE client is actively polling.
 */
export function startOrderSimulatorWorker(intervalMs = 5_000): () => void {
  let inFlight = false;
  let stopped = false;

  const timer = setInterval(async () => {
    if (stopped || inFlight) return;
    inFlight = true;
    try {
      const db = getDb();
      const activeOrders = await db
        .select()
        .from(orders)
        .where(notInArray(orders.status, ["DELIVERED", "CANCELLED"]))
        .limit(100);

      const now = new Date();
      for (const row of activeOrders) {
        if (stopped) break;
        await syncOrderStatus(row, db, now);
      }
    } catch (err) {
      console.error("[simulator] Background order sweep failed:", err);
    } finally {
      inFlight = false;
    }
  }, intervalMs);

  timer.unref?.();

  return () => {
    stopped = true;
    clearInterval(timer);
  };
}
