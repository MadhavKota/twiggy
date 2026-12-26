"use client";

import React, { useState } from "react";
import { AlertTriangle, Check, Clock, ShieldAlert, X } from "lucide-react";

export interface OrderPreviewPayload {
  confirmation_id: string;
  expires_at: string;
  restaurant_name: string;
  delivery_address: string;
  delivery_instructions: string | null;
  items: Array<{
    dish_id: string;
    name: string;
    unit_price: number;
    quantity: number;
    added_by_name: string;
    line_total: number;
  }>;
  subtotal: number;
  gst_amount: number;
  total_amount: number;
  eta_mins: number;
  distance_km?: number;
  budget_warning: string | null;
  requires_high_value_confirmation: boolean;
}

interface OrderPreviewCardProps {
  preview: OrderPreviewPayload;
  disabled?: boolean;
  onConfirm: (preview: OrderPreviewPayload, confirmHighValue: boolean) => void;
  onCancel: () => void;
}

export function OrderPreviewCard({
  preview,
  disabled = false,
  onConfirm,
  onCancel,
}: OrderPreviewCardProps) {
  const [highValueAck, setHighValueAck] = useState(false);
  const canSubmit =
    !disabled && (!preview.requires_high_value_confirmation || highValueAck);

  return (
    <div className="animate-appear rounded-xl border border-[#d6ccc0] bg-white p-4 shadow-[0_2px_10px_rgba(28,25,23,0.05)]">
      <div className="flex items-start justify-between gap-3 border-b border-[#e7e0d6] pb-3">
        <div>
          <h3 className="text-sm font-semibold text-[#1c1917]">
            Confirm Order · {preview.restaurant_name}
          </h3>
          <p className="mt-0.5 text-xs text-[#57534e]">
            Deliver to: {preview.delivery_address}
          </p>
        </div>
        <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[#e7e0d6] bg-[#faf7f2] px-2.5 py-1 text-xs font-medium tabular-nums text-[#1c1917]">
          <Clock className="h-3.5 w-3.5 text-[#c2410c]" />
          {preview.eta_mins} min
        </span>
      </div>

      <ul className="divide-y divide-[#f3ede4] py-2">
        {preview.items.map((item) => (
          <li
            key={`${item.dish_id}-${item.added_by_name}`}
            className="flex items-center justify-between gap-3 py-1.5 text-xs"
          >
            <div className="min-w-0">
              <span className="font-medium text-[#1c1917]">
                {item.quantity}× {item.name}
              </span>
              {item.added_by_name !== "Host" && (
                <span className="ml-1.5 rounded bg-[#f3ede4] px-1.5 py-0.5 text-[10px] text-[#57534e]">
                  {item.added_by_name}
                </span>
              )}
            </div>
            <span className="shrink-0 font-medium tabular-nums text-[#1c1917]">
              ₹{item.line_total}
            </span>
          </li>
        ))}
      </ul>

      {preview.delivery_instructions && (
        <p className="mt-1 rounded-lg bg-[#faf7f2] px-2.5 py-1.5 text-xs text-[#57534e]">
          Note: {preview.delivery_instructions}
        </p>
      )}

      <div className="mt-2 space-y-1 border-t border-[#e7e0d6] pt-2.5 text-xs">
        <div className="flex justify-between text-[#57534e]">
          <span>Item subtotal</span>
          <span className="tabular-nums">₹{preview.subtotal}</span>
        </div>
        <div className="flex justify-between text-[#57534e]">
          <span>GST (5%)</span>
          <span className="tabular-nums">₹{preview.gst_amount}</span>
        </div>
        <div className="flex justify-between pt-1 text-sm font-semibold text-[#1c1917]">
          <span>Total payable</span>
          <span className="tabular-nums">₹{preview.total_amount}</span>
        </div>
      </div>

      {preview.budget_warning && (
        <div className="mt-3 flex items-start gap-2 rounded-lg border border-[#fde68a] bg-[#fefce8] px-3 py-2 text-xs text-[#854d0e]">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{preview.budget_warning}</span>
        </div>
      )}

      {preview.requires_high_value_confirmation && (
        <label className="mt-3 flex cursor-pointer items-start gap-2.5 rounded-lg border border-[#fecaca] bg-[#fef2f2] px-3 py-2.5 text-xs text-[#991b1b]">
          <input
            type="checkbox"
            checked={highValueAck}
            onChange={(e) => setHighValueAck(e.target.checked)}
            disabled={disabled}
            className="mt-0.5 h-4 w-4 rounded border-[#b91c1c] accent-[#c2410c]"
          />
          <span className="flex items-start gap-1.5">
            <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              This order exceeds <strong>₹2,000</strong>. I explicitly confirm placing this
              high-value order for <strong>₹{preview.total_amount}</strong>.
            </span>
          </span>
        </label>
      )}

      <div className="mt-4 flex items-center gap-2">
        <button
          type="button"
          onClick={() => onConfirm(preview, highValueAck)}
          disabled={!canSubmit}
          className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#c2410c] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#9a3412] disabled:cursor-not-allowed disabled:opacity-45"
        >
          <Check className="h-3.5 w-3.5" />
          Confirm &amp; Place Order
        </button>
        <button
          type="button"
          onClick={onCancel}
          disabled={disabled}
          className="inline-flex items-center justify-center gap-1 rounded-lg border border-[#d6ccc0] bg-white px-3.5 py-2 text-xs font-medium text-[#57534e] transition-colors hover:bg-[#faf7f2] disabled:opacity-45"
        >
          <X className="h-3.5 w-3.5" />
          Cancel
        </button>
      </div>
      <p className="mt-2 font-mono text-[10px] text-[#78716c]">
        Confirmation ID: {preview.confirmation_id}
      </p>
    </div>
  );
}
