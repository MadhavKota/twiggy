"use client";

import React, { useEffect, useState } from "react";
import { X } from "lucide-react";
import {
  ALLERGEN_KEYS,
  DIET_VALUES,
  getSupportedCityNames,
  type AllergenKey,
  type Diet,
  type UserProfileDTO,
} from "@twiggy/shared";
import { ConnectAppSection } from "@/components/ConnectAppSection";

interface ProfileDrawerProps {
  open: boolean;
  profile: UserProfileDTO | null;
  onClose: () => void;
  onSave: (updates: {
    name: string;
    city: string;
    address_text: string;
    diet: Diet;
    allergens: AllergenKey[];
    default_budget: number;
  }) => Promise<void>;
}

const CITY_OPTIONS = getSupportedCityNames();

export function ProfileDrawer({ open, profile, onClose, onSave }: ProfileDrawerProps) {
  const [name, setName] = useState("");
  const [city, setCity] = useState("Bengaluru");
  const [addressText, setAddressText] = useState("");
  const [diet, setDiet] = useState<Diet>("veg");
  const [allergens, setAllergens] = useState<AllergenKey[]>([]);
  const [defaultBudget, setDefaultBudget] = useState("500");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (profile && open) {
      setName(profile.name);
      setCity(profile.city);
      setAddressText(profile.address_text);
      setDiet(profile.diet);
      setAllergens(profile.allergens);
      setDefaultBudget(String(profile.default_budget));
      setError(null);
    }
  }, [profile, open]);

  if (!open || !profile) return null;

  const toggleAllergen = (key: AllergenKey) => {
    setAllergens((prev) =>
      prev.includes(key) ? prev.filter((a) => a !== key) : [...prev, key],
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedName = name.trim();
    const trimmedAddress = addressText.trim();
    const parsedBudget = Number(defaultBudget);
    if (!trimmedName) {
      setError("Please enter your name.");
      return;
    }
    if (trimmedAddress.length < 3) {
      setError("Delivery address must be at least 3 characters.");
      return;
    }
    if (!defaultBudget.trim() || !Number.isInteger(parsedBudget) || parsedBudget < 50 || parsedBudget > 50000) {
      setError("Default budget must be a whole number between ₹50 and ₹50,000.");
      return;
    }

    setSaving(true);
    try {
      await onSave({
        name: trimmedName,
        city,
        address_text: trimmedAddress,
        diet,
        allergens,
        default_budget: parsedBudget,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update profile.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-[#1c1917]/30 backdrop-blur-[1px]">
      <div
        className="animate-appear flex h-full w-full max-w-md flex-col border-l border-[#e7e0d6] bg-white shadow-[-8px_0_32px_rgba(28,25,23,0.12)]"
        role="dialog"
        aria-modal="true"
        aria-label="Edit dining profile"
      >
        <header className="flex items-center justify-between border-b border-[#e7e0d6] px-5 py-4">
          <div>
            <h2 className="text-base font-semibold text-[#1c1917]">Dining Profile</h2>
            <p className="text-xs text-[#57534e]">
              Changes apply immediately to search, cart warnings, and checkout checks.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[#78716c] hover:bg-[#faf7f2] hover:text-[#1c1917]"
            aria-label="Close profile drawer"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          <ConnectAppSection />

          {error && (
            <p className="rounded-lg border border-[#fecaca] bg-[#fef2f2] px-3 py-2 text-xs text-[#b91c1c]">
              {error}
            </p>
          )}

          <div>
            <label htmlFor="profile-email" className="mb-1 block text-xs font-medium text-[#1c1917]">
              Email
            </label>
            <input
              id="profile-email"
              type="email"
              value={profile.email}
              readOnly
              className="w-full rounded-lg border border-[#e7e0d6] bg-[#f3ede4] px-3 py-2 text-sm text-[#57534e]"
            />
          </div>

          <div>
            <label htmlFor="profile-name" className="mb-1 block text-xs font-medium text-[#1c1917]">
              Name
            </label>
            <input
              id="profile-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              maxLength={100}
              className="w-full rounded-lg border border-[#d6ccc0] bg-[#faf7f2] px-3 py-2 text-sm text-[#1c1917]"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="profile-city" className="mb-1 block text-xs font-medium text-[#1c1917]">
                City
              </label>
              <select
                id="profile-city"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                className="w-full rounded-lg border border-[#d6ccc0] bg-[#faf7f2] px-3 py-2 text-sm text-[#1c1917]"
              >
                {CITY_OPTIONS.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="profile-budget" className="mb-1 block text-xs font-medium text-[#1c1917]">
                Default budget (₹)
              </label>
              <input
                id="profile-budget"
                type="number"
                required
                min={50}
                max={50000}
                step={50}
                value={defaultBudget}
                onChange={(e) => setDefaultBudget(e.target.value)}
                className="w-full rounded-lg border border-[#d6ccc0] bg-[#faf7f2] px-3 py-2 text-sm tabular-nums text-[#1c1917]"
              />
            </div>
          </div>

          <div>
            <label htmlFor="profile-address" className="mb-1 block text-xs font-medium text-[#1c1917]">
              Delivery address
            </label>
            <input
              id="profile-address"
              type="text"
              value={addressText}
              onChange={(e) => setAddressText(e.target.value)}
              required
              minLength={3}
              maxLength={300}
              className="w-full rounded-lg border border-[#d6ccc0] bg-[#faf7f2] px-3 py-2 text-sm text-[#1c1917]"
            />
          </div>

          <div>
            <span className="mb-1.5 block text-xs font-medium text-[#1c1917]">
              Diet preference
            </span>
            <div className="grid grid-cols-2 gap-2">
              {DIET_VALUES.map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDiet(d)}
                  className={`rounded-lg border px-3 py-2 text-xs font-medium capitalize transition-colors ${
                    diet === d
                      ? "border-[#c2410c] bg-[#fff1e6] text-[#c2410c]"
                      : "border-[#d6ccc0] bg-white text-[#57534e] hover:bg-[#faf7f2]"
                  }`}
                >
                  {d === "nonveg" ? "Non-Veg" : d}
                </button>
              ))}
            </div>
          </div>

          <div>
            <span className="mb-1.5 block text-xs font-medium text-[#1c1917]">
              Blocked allergens ({allergens.length} selected)
            </span>
            <div className="flex flex-wrap gap-2">
              {ALLERGEN_KEYS.map((key) => {
                const active = allergens.includes(key);
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => toggleAllergen(key)}
                    className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                      active
                        ? "border-[#b91c1c] bg-[#fef2f2] text-[#b91c1c]"
                        : "border-[#d6ccc0] bg-white text-[#57534e] hover:bg-[#faf7f2]"
                    }`}
                  >
                    {key.replace("_", " ")}
                  </button>
                );
              })}
            </div>
          </div>

          <p className="rounded-lg bg-[#faf7f2] px-3 py-2 text-[11px] text-[#57534e]">
            Note: Updating diet, city, or allergens keeps existing items in your cart so you
            can review conflict warning badges before ordering.
          </p>

          <div className="flex items-center gap-2 pt-2">
            <button
              type="submit"
              disabled={saving}
              className="flex-1 rounded-lg bg-[#c2410c] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#9a3412] disabled:opacity-50"
            >
              {saving ? "Saving…" : "Save Profile"}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-[#d6ccc0] bg-white px-4 py-2.5 text-sm font-medium text-[#57534e] hover:bg-[#faf7f2]"
            >
              Cancel
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
