"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import {
  AlertTriangle,
  Minus,
  Plus,
  ShieldCheck,
  ShoppingBag,
  Users,
  UtensilsCrossed,
} from "lucide-react";
import { sanitizeText } from "@twiggy/shared";
import { twiggyApi, type GroupOrderView } from "@/lib/api";

export default function GroupOrderPage() {
  const params = useParams<{ token: string }>();
  const token = String(params?.token ?? "");
  const [group, setGroup] = useState<GroupOrderView | null>(null);
  const [guestName, setGuestName] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyDishId, setBusyDishId] = useState<string | null>(null);

  const loadGroup = useCallback(async () => {
    if (!token) return;
    try {
      const res = await twiggyApi.getGroupOrder(token);
      setGroup(res.group);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load group order.");
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    loadGroup();
    const interval = setInterval(loadGroup, 3000);
    return () => clearInterval(interval);
  }, [loadGroup]);

  const handleUpdateQty = async (dishId: string, nextQty: number) => {
    const cleanName = sanitizeText(guestName, "user").sanitized.trim();
    if (!cleanName) {
      setActionError("Enter your name first before adding items to the shared cart.");
      return;
    }
    if (cleanName.toLowerCase() === "host") {
      setActionError("Please use your own name (not 'Host').");
      return;
    }
    setBusyDishId(dishId);
    setActionError(null);
    try {
      const res = await twiggyApi.addGroupOrderItem(token, {
        dish_id: dishId,
        quantity: Math.max(0, Math.min(20, nextQty)),
        added_by_name: cleanName,
      });
      setGroup(res.group);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Could not add item.");
    } finally {
      setBusyDishId(null);
    }
  };

  const getMyQtyForDish = (dishId: string) => {
    const cleanName = sanitizeText(guestName, "user").sanitized.trim().toLowerCase();
    if (!cleanName || !group) return 0;
    const match = group.items.find(
      (i) => i.dish_id === dishId && i.added_by_name.toLowerCase() === cleanName,
    );
    return match?.quantity ?? 0;
  };

  if (loading) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-canvas px-4">
        <p className="text-sm text-[#57534e]">Loading shared group order…</p>
      </main>
    );
  }

  if (error || !group) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-canvas px-4">
        <div className="max-w-md rounded-2xl border border-[#fecaca] bg-white p-6 text-center">
          <AlertTriangle className="mx-auto h-6 w-6 text-[#b91c1c]" />
          <h1 className="mt-3 font-serif text-xl font-medium text-[#1c1917]">
            Group link unavailable
          </h1>
          <p className="mt-1 text-sm text-[#57534e]">
            {error ?? "This share link may have expired or been revoked by the host."}
          </p>
        </div>
      </main>
    );
  }

  return (
    <div className="min-h-screen bg-canvas">
      <header className="sticky top-0 z-20 border-b border-[#e7e0d6] bg-white/95 backdrop-blur-xs">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[#c2410c] text-white">
              <UtensilsCrossed className="h-4 w-4" />
            </span>
            <div>
              <h1 className="text-sm font-semibold text-[#1c1917]">
                Twiggy Group Order
                {group.restaurant ? ` · ${group.restaurant.name}` : ""}
              </h1>
              <p className="text-[11px] text-[#57534e]">
                Live sync every 3s · Host places the final order
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-1.5 text-[11px]">
            <span className="rounded-full border border-[#e7e0d6] bg-[#faf7f2] px-2.5 py-0.5 font-medium text-[#1c1917]">
              {group.host_profile_badges.city}
            </span>
            <span className="rounded-full border border-[#bbf7d0] bg-[#ecfdf3] px-2.5 py-0.5 font-medium capitalize text-[#15803d]">
              Host: {group.host_profile_badges.diet}
            </span>
            {group.host_profile_badges.allergens.length > 0 && (
              <span className="rounded-full border border-[#fecaca] bg-[#fef2f2] px-2.5 py-0.5 font-medium text-[#b91c1c]">
                No {group.host_profile_badges.allergens.join(", ")}
              </span>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto grid max-w-6xl grid-cols-1 gap-6 px-4 py-6 sm:px-6 lg:grid-cols-[1fr_340px]">
        <section className="space-y-4">
          <div className="rounded-xl border border-[#e7e0d6] bg-white p-4">
            <label htmlFor="guest-name" className="block text-xs font-semibold text-[#1c1917]">
              Your name (shown on items you add)
            </label>
            <input
              id="guest-name"
              type="text"
              maxLength={40}
              value={guestName}
              onChange={(e) => setGuestName(e.target.value)}
              placeholder="e.g. Priya"
              className="mt-1.5 w-full max-w-xs rounded-lg border border-[#d6ccc0] bg-[#faf7f2] px-3 py-2 text-sm text-[#1c1917]"
            />
            <p className="mt-1.5 text-[11px] text-[#78716c]">
              Every dish you add is automatically checked against the host&apos;s diet, allergen,
              city, and open-hours guardrails.
            </p>
          </div>

          {actionError && (
            <div className="flex items-start gap-2 rounded-xl border border-[#fecaca] bg-[#fef2f2] px-4 py-3 text-xs text-[#991b1b]">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{actionError}</span>
            </div>
          )}

          {!group.restaurant ? (
            <div className="rounded-xl border border-[#e7e0d6] bg-white p-8 text-center">
              <p className="text-sm font-medium text-[#1c1917]">
                Waiting for the host to pick a restaurant
              </p>
              <p className="mt-1 text-xs text-[#78716c]">
                This page updates automatically every 3 seconds.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              <h2 className="text-sm font-semibold text-[#1c1917]">
                Menu · {group.restaurant.name}
              </h2>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {group.menu.map((dish) => {
                  const myQty = getMyQtyForDish(dish.id);
                  const isBusy = busyDishId === dish.id;
                  return (
                    <article
                      key={dish.id}
                      className={`flex flex-col justify-between rounded-xl border p-4 ${
                        dish.safe_for_user
                          ? "border-[#e7e0d6] bg-white"
                          : "border-[#fecaca]/80 bg-[#fef2f2]/40"
                      }`}
                    >
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <h3 className="text-sm font-semibold text-[#1c1917]">{dish.name}</h3>
                          <span className="shrink-0 text-sm font-semibold tabular-nums text-[#1c1917]">
                            ₹{dish.price}
                          </span>
                        </div>
                        {dish.merchant_description && (
                          <p className="mt-1 text-xs text-[#57534e]">
                            {dish.merchant_description}
                          </p>
                        )}
                        <div className="mt-2 flex flex-wrap gap-1.5 text-[10px] font-medium">
                          {dish.safe_for_user ? (
                            <span className="inline-flex items-center gap-1 rounded border border-[#bbf7d0] bg-[#ecfdf3] px-1.5 py-0.5 text-[#15803d]">
                              <ShieldCheck className="h-3 w-3" />
                              Safe for group
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded border border-[#fecaca] bg-[#fef2f2] px-1.5 py-0.5 text-[#b91c1c]">
                              <AlertTriangle className="h-3 w-3" />
                              Blocked by host rules
                            </span>
                          )}
                          <span className="rounded bg-[#f3ede4] px-1.5 py-0.5 capitalize text-[#57534e]">
                            {dish.spice_level.replace("_", " ")}
                          </span>
                        </div>
                        {!dish.safe_for_user && dish.conflict_reason && (
                          <p className="mt-1.5 text-[11px] text-[#b91c1c]">{dish.conflict_reason}</p>
                        )}
                      </div>

                      <div className="mt-3 flex items-center justify-end">
                        {myQty > 0 ? (
                          <div className="inline-flex items-center gap-2 rounded-lg border border-[#c2410c] bg-[#fff1e6] px-1.5 py-1">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleUpdateQty(dish.id, myQty - 1)}
                              className="rounded p-1 text-[#c2410c] hover:bg-white/70"
                              aria-label="Decrease quantity"
                            >
                              <Minus className="h-3.5 w-3.5" />
                            </button>
                            <span className="min-w-4 text-center text-xs font-semibold tabular-nums text-[#1c1917]">
                              {myQty}
                            </span>
                            <button
                              type="button"
                              disabled={isBusy || !dish.safe_for_user}
                              onClick={() => handleUpdateQty(dish.id, myQty + 1)}
                              className="rounded p-1 text-[#c2410c] hover:bg-white/70 disabled:opacity-40"
                              aria-label="Increase quantity"
                            >
                              <Plus className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={isBusy || !dish.safe_for_user}
                            onClick={() => handleUpdateQty(dish.id, 1)}
                            className="inline-flex items-center gap-1 rounded-lg bg-[#c2410c] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#9a3412] disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            <Plus className="h-3.5 w-3.5" />
                            Add
                          </button>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        <aside className="h-fit rounded-xl border border-[#e7e0d6] bg-white p-4 lg:sticky lg:top-20">
          <div className="flex items-center gap-2 border-b border-[#e7e0d6] pb-3">
            <ShoppingBag className="h-4 w-4 text-[#c2410c]" />
            <h2 className="text-sm font-semibold text-[#1c1917]">Shared Cart</h2>
            <span className="ml-auto inline-flex items-center gap-1 text-[11px] text-[#78716c]">
              <Users className="h-3.5 w-3.5" />
              {new Set(group.items.map((i) => i.added_by_name)).size}
            </span>
          </div>

          {group.items.length === 0 ? (
            <p className="py-6 text-center text-xs text-[#78716c]">
              No items yet. Enter your name and add a dish!
            </p>
          ) : (
            <>
              <ul className="divide-y divide-[#f3ede4] py-2">
                {group.items.map((item) => (
                  <li
                    key={item.id}
                    className="flex items-start justify-between gap-2 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-medium text-[#1c1917]">
                        {item.quantity}× {item.name}
                      </p>
                      <span className="mt-0.5 inline-block rounded bg-[#f3ede4] px-1.5 py-0.5 text-[10px] text-[#57534e]">
                        Added by {item.added_by_name}
                      </span>
                    </div>
                    <span className="shrink-0 font-medium tabular-nums text-[#1c1917]">
                      ₹{item.line_total}
                    </span>
                  </li>
                ))}
              </ul>
              <div className="space-y-1 border-t border-[#e7e0d6] pt-2.5 text-xs">
                <div className="flex justify-between text-[#57534e]">
                  <span>Subtotal</span>
                  <span className="tabular-nums">₹{group.subtotal}</span>
                </div>
                <div className="flex justify-between text-[#57534e]">
                  <span>GST (5%)</span>
                  <span className="tabular-nums">₹{group.gst_amount}</span>
                </div>
                <div className="flex justify-between pt-1 text-sm font-semibold text-[#1c1917]">
                  <span>Total</span>
                  <span className="tabular-nums">₹{group.total_amount}</span>
                </div>
              </div>
              <p className="mt-3 rounded-lg bg-[#faf7f2] px-3 py-2 text-[11px] text-[#57534e]">
                Only the host can clear, switch restaurants, or place the final order.
              </p>
            </>
          )}
        </aside>
      </main>
    </div>
  );
}
