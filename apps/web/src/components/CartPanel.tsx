"use client";

import React, { useState } from "react";
import {
  AlertTriangle,
  Check,
  Clock,
  Copy,
  Link2,
  ShieldCheck,
  ShoppingBag,
  Trash2,
  Users,
} from "lucide-react";
import type { CartDTO, UserProfileDTO } from "@twiggy/shared";

interface CartPanelProps {
  cart: CartDTO | null;
  profile: UserProfileDTO | null;
  loading?: boolean;
  onRemoveItem: (cartItemId: string) => void;
  onClearCart: () => void;
  onStartGroupOrder: () => Promise<string | null>;
  onRevokeShare: () => Promise<void>;
  onRequestPreview: () => void;
}

export function CartPanel({
  cart,
  profile,
  loading = false,
  onRemoveItem,
  onClearCart,
  onStartGroupOrder,
  onRevokeShare,
  onRequestPreview,
}: CartPanelProps) {
  const [sharing, setSharing] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);

  const handleShare = async () => {
    setSharing(true);
    try {
      const token = await onStartGroupOrder();
      if (token && typeof window !== "undefined") {
        const url = `${window.location.origin}/group/${token}`;
        await navigator.clipboard.writeText(url).catch(() => undefined);
        setCopiedUrl(url);
        setTimeout(() => setCopiedUrl(null), 5000);
      }
    } finally {
      setSharing(false);
    }
  };

  const hasItems = Boolean(cart && cart.items.length > 0);
  const hasConflicts = Boolean(cart && cart.conflicting_items.length > 0);

  return (
    <section className="flex flex-col rounded-xl border border-[#e7e0d6] bg-white">
      <header className="flex items-center justify-between border-b border-[#e7e0d6] px-4 py-3">
        <div className="flex items-center gap-2">
          <ShoppingBag className="h-4 w-4 text-[#c2410c]" />
          <h2 className="text-sm font-semibold text-[#1c1917]">Live Cart</h2>
          {hasItems && (
            <span className="rounded-full bg-[#fff1e6] px-2 py-0.5 text-[11px] font-semibold tabular-nums text-[#c2410c]">
              {cart!.items.reduce((sum, i) => sum + i.quantity, 0)}
            </span>
          )}
        </div>
        {hasItems && (
          <button
            type="button"
            onClick={onClearCart}
            className="text-xs font-medium text-[#78716c] transition-colors hover:text-[#b91c1c]"
          >
            Clear
          </button>
        )}
      </header>

      <div className="p-4">
        {loading && !cart ? (
          <p className="text-xs text-[#78716c]">Loading cart…</p>
        ) : !hasItems ? (
          <div className="py-6 text-center">
            <p className="text-sm font-medium text-[#1c1917]">Your cart is empty</p>
            <p className="mt-1 text-xs text-[#78716c]">
              Ask Genie to search safe dishes and add them here.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {cart!.restaurant_name && (
              <div className="flex items-center justify-between gap-2">
                <p className="truncate text-xs font-semibold text-[#1c1917]">
                  {cart!.restaurant_name}
                </p>
                {cart!.eta_mins !== null && (
                  <span className="inline-flex shrink-0 items-center gap-1 text-[11px] tabular-nums text-[#57534e]">
                    <Clock className="h-3 w-3 text-[#c2410c]" />
                    {cart!.eta_mins}m
                  </span>
                )}
              </div>
            )}

            {hasConflicts && (
              <div className="rounded-lg border border-[#fecaca] bg-[#fef2f2] px-3 py-2 text-xs text-[#991b1b]">
                <p className="flex items-center gap-1.5 font-semibold">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  Profile conflict detected
                </p>
                <p className="mt-0.5 text-[11px]">
                  Remove conflicting items before checkout — your profile changed since adding them.
                </p>
              </div>
            )}

            <ul className="divide-y divide-[#f3ede4]">
              {cart!.items.map((item) => (
                <li key={item.id} className="py-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-medium text-[#1c1917]">
                        {item.quantity}× {item.name}
                      </p>
                      <div className="mt-1 flex flex-wrap items-center gap-1">
                        {item.added_by_name !== "Host" && (
                          <span className="rounded bg-[#f3ede4] px-1.5 py-0.5 text-[10px] font-medium text-[#57534e]">
                            {item.added_by_name}
                          </span>
                        )}
                        {item.safe_for_user ? (
                          <>
                            {profile?.diet === "jain" && item.is_jain_friendly && (
                              <span className="inline-flex items-center gap-0.5 rounded border border-[#bbf7d0] bg-[#ecfdf3] px-1.5 py-0.5 text-[10px] font-medium text-[#15803d]">
                                <ShieldCheck className="h-2.5 w-2.5" />
                                Jain Safe
                              </span>
                            )}
                            {(profile?.allergens?.length ?? 0) > 0 ? (
                              <span className="inline-flex items-center gap-0.5 rounded border border-[#bbf7d0] bg-[#ecfdf3] px-1.5 py-0.5 text-[10px] font-medium text-[#15803d]">
                                <Check className="h-2.5 w-2.5" />
                                Allergen Free
                              </span>
                            ) : (
                              !(profile?.diet === "jain" && item.is_jain_friendly) && (
                                <span className="inline-flex items-center gap-0.5 rounded border border-[#bbf7d0] bg-[#ecfdf3] px-1.5 py-0.5 text-[10px] font-medium text-[#15803d]">
                                  <Check className="h-2.5 w-2.5" />
                                  Safe for you
                                </span>
                              )
                            )}
                          </>
                        ) : (
                          <span className="inline-flex items-center gap-0.5 rounded border border-[#fecaca] bg-[#fef2f2] px-1.5 py-0.5 text-[10px] font-medium text-[#b91c1c]">
                            <AlertTriangle className="h-2.5 w-2.5" />
                            Conflict
                          </span>
                        )}
                      </div>
                      {!item.safe_for_user && item.conflict_reason && (
                        <p className="mt-1 text-[11px] text-[#b91c1c]">{item.conflict_reason}</p>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className="text-xs font-medium tabular-nums text-[#1c1917]">
                        ₹{item.line_total}
                      </span>
                      <button
                        type="button"
                        onClick={() => onRemoveItem(item.id)}
                        className="rounded p-1 text-[#78716c] hover:bg-[#fef2f2] hover:text-[#b91c1c]"
                        aria-label={`Remove ${item.name}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>

            <div className="space-y-1 border-t border-[#e7e0d6] pt-2.5 text-xs">
              <div className="flex justify-between text-[#57534e]">
                <span>Subtotal</span>
                <span className="tabular-nums">₹{cart!.subtotal}</span>
              </div>
              <div className="flex justify-between text-[#57534e]">
                <span>GST (5%)</span>
                <span className="tabular-nums">₹{cart!.gst_amount}</span>
              </div>
              <div className="flex justify-between pt-1 text-sm font-semibold text-[#1c1917]">
                <span>Total</span>
                <span className="tabular-nums">₹{cart!.total_amount}</span>
              </div>
            </div>

            {cart!.budget_comparison.budget_warning && (
              <p className="rounded-lg border border-[#fde68a] bg-[#fefce8] px-2.5 py-1.5 text-[11px] text-[#854d0e]">
                {cart!.budget_comparison.budget_warning}
              </p>
            )}

            <button
              type="button"
              onClick={onRequestPreview}
              disabled={hasConflicts}
              className="w-full rounded-lg bg-[#c2410c] px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#9a3412] disabled:cursor-not-allowed disabled:opacity-45"
            >
              Preview Order in Chat
            </button>

            <div className="border-t border-[#e7e0d6] pt-3">
              {cart!.share_token ? (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="inline-flex items-center gap-1.5 font-medium text-[#15803d]">
                      <Users className="h-3.5 w-3.5" />
                      Group order active
                    </span>
                    <button
                      type="button"
                      onClick={onRevokeShare}
                      className="text-[11px] text-[#78716c] hover:text-[#b91c1c]"
                    >
                      Revoke
                    </button>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      readOnly
                      value={
                        typeof window !== "undefined"
                          ? `${window.location.origin}/group/${cart!.share_token}`
                          : `/group/${cart!.share_token}`
                      }
                      className="min-w-0 flex-1 rounded border border-[#e7e0d6] bg-[#faf7f2] px-2 py-1 font-mono text-[10px] text-[#57534e]"
                    />
                    <button
                      type="button"
                      onClick={handleShare}
                      className="inline-flex shrink-0 items-center gap-1 rounded border border-[#d6ccc0] bg-white px-2 py-1 text-[11px] font-medium text-[#1c1917] hover:bg-[#faf7f2]"
                      title="Rotate & copy link"
                    >
                      <Copy className="h-3 w-3" />
                      Rotate
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={handleShare}
                  disabled={sharing}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-[#d6ccc0] bg-[#faf7f2] px-3 py-2 text-xs font-medium text-[#1c1917] transition-colors hover:bg-[#f3ede4] disabled:opacity-50"
                >
                  <Link2 className="h-3.5 w-3.5 text-[#c2410c]" />
                  {sharing ? "Creating link…" : "Start Group Order"}
                </button>
              )}
              {copiedUrl && (
                <p className="mt-1.5 text-[11px] font-medium text-[#15803d]">
                  Copied share link to clipboard.
                </p>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
