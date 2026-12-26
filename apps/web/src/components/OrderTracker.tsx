"use client";

import React, { useEffect, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  MapPin,
  PackageCheck,
  RefreshCw,
  WifiOff,
  XCircle,
} from "lucide-react";
import { computeRemainingEtaMins, type OrderDTO } from "@twiggy/shared";
import type { OrderStreamState } from "@/lib/api";

interface OrderTrackerProps {
  order: OrderDTO | null;
  variant?: "panel" | "chat";
  connectionState?: OrderStreamState;
  cancelling?: boolean;
  cancelError?: string | null;
  onCancelOrder: (orderId: string) => void;
  onRetryStream?: () => void;
}

export function OrderTracker({
  order,
  variant = "panel",
  connectionState = "idle",
  cancelling = false,
  cancelError = null,
  onCancelOrder,
  onRetryStream,
}: OrderTrackerProps) {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const isTerminal =
    !order || order.status === "DELIVERED" || order.status === "CANCELLED";

  useEffect(() => {
    if (isTerminal) return;
    setNowMs(Date.now());
    const interval = setInterval(() => {
      setNowMs(Date.now());
    }, 1_000);
    return () => clearInterval(interval);
  }, [order?.id, order?.status, isTerminal]);

  if (!order) {
    if (variant === "chat") return null;
    return (
      <section className="rounded-xl border border-[#e7e0d6] bg-white p-4">
        <div className="flex items-center gap-2">
          <PackageCheck className="h-4 w-4 text-[#c2410c]" />
          <h2 className="text-sm font-semibold text-[#1c1917]">Order Tracker</h2>
        </div>
        <p className="mt-2 text-xs text-[#78716c]">
          No active order right now. Placed orders stream live updates here.
        </p>
      </section>
    );
  }

  const isCancelled = order.status === "CANCELLED";
  const isDelivered = order.status === "DELIVERED";
  const canCancel = order.status === "PLACED" || order.status === "ACCEPTED";
  const isChat = variant === "chat";

  const liveRemainingEtaMins = isTerminal
    ? 0
    : computeRemainingEtaMins(
        order.status,
        order.eta_mins,
        new Date(order.placed_at),
        new Date(nowMs),
      );

  const showLiveBadge = !isTerminal && connectionState !== "idle";

  return (
    <section
      className={`animate-appear rounded-xl border bg-white p-4 ${
        isChat
          ? "border-[#d6ccc0] shadow-[0_2px_10px_rgba(28,25,23,0.05)]"
          : "border-[#e7e0d6]"
      }`}
    >
      <div className="flex items-start justify-between gap-2 border-b border-[#e7e0d6] pb-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <PackageCheck className="h-4 w-4 shrink-0 text-[#c2410c]" />
            <h2 className="truncate text-sm font-semibold text-[#1c1917]">
              {isChat ? `Live Order · ${order.restaurant_name}` : order.restaurant_name}
            </h2>
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-2">
            <p className="font-mono text-[10px] text-[#78716c]">{order.id}</p>
            {showLiveBadge && (
              <span
                className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-medium ${
                  connectionState === "live"
                    ? "bg-[#ecfdf3] text-[#15803d]"
                    : connectionState === "reconnecting" || connectionState === "connecting"
                      ? "bg-[#fefce8] text-[#854d0e]"
                      : "bg-[#fef2f2] text-[#b91c1c]"
                }`}
              >
                {connectionState === "live" ? (
                  <>
                    <span className="h-1.5 w-1.5 rounded-full bg-[#15803d] animate-pulse" />
                    Live
                  </>
                ) : connectionState === "reconnecting" || connectionState === "connecting" ? (
                  <>
                    <RefreshCw className="h-2.5 w-2.5 animate-spin" />
                    {connectionState === "connecting" ? "Connecting" : "Reconnecting"}
                  </>
                ) : (
                  <>
                    <WifiOff className="h-2.5 w-2.5" />
                    Disconnected
                  </>
                )}
              </span>
            )}
          </div>
        </div>
        <span
          className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
            isCancelled
              ? "border border-[#fecaca] bg-[#fef2f2] text-[#b91c1c]"
              : isDelivered
                ? "border border-[#bbf7d0] bg-[#ecfdf3] text-[#15803d]"
                : "border border-[#fed7aa] bg-[#fff1e6] text-[#c2410c]"
          }`}
        >
          {order.status.replace(/_/g, " ")}
        </span>
      </div>

      {!isTerminal && (
        <div className="mt-2.5 flex items-center justify-between gap-2 text-xs text-[#57534e]">
          <div className="flex items-center gap-1.5">
            <Clock className="h-3.5 w-3.5 text-[#c2410c]" />
            <span className="tabular-nums">
              Estimated arrival in ~{liveRemainingEtaMins} min
            </span>
          </div>
          {connectionState === "error" && onRetryStream && (
            <button
              type="button"
              onClick={onRetryStream}
              className="inline-flex items-center gap-1 rounded-md border border-[#d6ccc0] bg-[#faf7f2] px-2 py-0.5 text-[10px] font-medium text-[#1c1917] hover:bg-[#f3ede4]"
            >
              <RefreshCw className="h-2.5 w-2.5" />
              Reconnect
            </button>
          )}
        </div>
      )}

      {isChat && order.items_snapshot.length > 0 && (
        <ul className="mt-2.5 space-y-1 border-t border-[#f3ede4] pt-2.5 text-xs">
          {order.items_snapshot.map((item) => (
            <li
              key={`${item.dish_id}-${item.added_by_name}`}
              className="flex items-center justify-between gap-2 text-[#57534e]"
            >
              <span className="min-w-0 truncate">
                <span className="font-medium text-[#1c1917]">
                  {item.quantity}× {item.name}
                </span>
                {item.added_by_name !== "Host" && (
                  <span className="ml-1.5 rounded bg-[#f3ede4] px-1.5 py-0.5 text-[10px] text-[#57534e]">
                    {item.added_by_name}
                  </span>
                )}
              </span>
              <span className="shrink-0 tabular-nums text-[#1c1917]">
                ₹{item.line_total}
              </span>
            </li>
          ))}
        </ul>
      )}

      {isChat && order.delivery_address && (
        <div className="mt-2.5 flex items-start gap-1.5 rounded-lg bg-[#faf7f2] px-2.5 py-1.5 text-[11px] text-[#57534e]">
          <MapPin className="mt-0.5 h-3 w-3 shrink-0 text-[#78716c]" />
          <div className="min-w-0">
            <p className="truncate">{order.delivery_address}</p>
            {order.delivery_instructions && (
              <p className="mt-0.5 text-[#78716c]">Note: {order.delivery_instructions}</p>
            )}
          </div>
        </div>
      )}

      {isCancelled ? (
        <div className="mt-3 flex items-start gap-2 rounded-lg border border-[#fecaca] bg-[#fef2f2] px-3 py-2 text-xs text-[#991b1b]">
          <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>
            Order cancelled{order.cancellation_reason ? `: ${order.cancellation_reason}` : "."}
          </span>
        </div>
      ) : (
        <ol className="mt-3 space-y-2">
          {order.timeline.map((step) => (
            <li key={step.status} className="flex items-center gap-2.5 text-xs">
              {step.reached ? (
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#15803d]" />
              ) : (
                <span className="h-3.5 w-3.5 shrink-0 rounded-full border border-[#d6ccc0] bg-[#faf7f2]" />
              )}
              <span
                className={
                  step.reached ? "font-medium text-[#1c1917]" : "text-[#78716c]"
                }
              >
                {step.label}
              </span>
            </li>
          ))}
        </ol>
      )}

      {cancelError && (
        <div className="mt-3 flex items-start gap-2 rounded-lg border border-[#fecaca] bg-[#fef2f2] px-3 py-2 text-xs text-[#991b1b]">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{cancelError}</span>
        </div>
      )}

      <div className="mt-3 flex items-center justify-between border-t border-[#f3ede4] pt-2.5 text-xs">
        <span className="text-[#57534e]">Total paid</span>
        <span className="font-semibold tabular-nums text-[#1c1917]">
          ₹{order.total_amount}
        </span>
      </div>

      {canCancel && (
        <button
          type="button"
          onClick={() => onCancelOrder(order.id)}
          disabled={cancelling}
          className="mt-3 w-full rounded-lg border border-[#fecaca] bg-[#fef2f2] px-3 py-1.5 text-xs font-medium text-[#b91c1c] transition-colors hover:bg-[#fee2e2] disabled:opacity-50"
        >
          {cancelling ? "Cancelling…" : "Cancel Order"}
        </button>
      )}
    </section>
  );
}
