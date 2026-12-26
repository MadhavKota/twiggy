"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, UtensilsCrossed } from "lucide-react";
import {
  ALLERGEN_KEYS,
  DIET_VALUES,
  getSupportedCityNames,
  type AllergenKey,
  type Diet,
} from "@twiggy/shared";
import { setStoredToken, twiggyApi } from "@/lib/api";

const CITIES = getSupportedCityNames();

export default function SignupPage() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [city, setCity] = useState("Bengaluru");
  const [addressText, setAddressText] = useState("");
  const [diet, setDiet] = useState<Diet>("veg");
  const [allergens, setAllergens] = useState<AllergenKey[]>([]);
  const [defaultBudget, setDefaultBudget] = useState("500");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
      setError("Please enter your full name.");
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

    setLoading(true);
    try {
      const res = await twiggyApi.signup({
        name: trimmedName,
        email: email.trim(),
        password,
        city,
        address_text: trimmedAddress,
        diet,
        allergens,
        default_budget: parsedBudget,
      });
      setStoredToken(res.token);
      router.replace("/");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create account.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-canvas px-4 py-10">
      <div className="w-full max-w-lg rounded-2xl border border-[#e7e0d6] bg-white p-8 shadow-[0_8px_30px_rgba(28,25,23,0.06)]">
        <div className="flex items-center gap-2.5">
          <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-[#c2410c] text-white">
            <UtensilsCrossed className="h-4 w-4" />
          </span>
          <span className="font-serif text-2xl font-medium tracking-tight text-[#1c1917]">
            Twiggy
          </span>
        </div>

        <h1 className="mt-5 font-serif text-3xl font-medium tracking-tight text-[#1c1917]">
          Set up your dining profile
        </h1>
        <p className="mt-1.5 text-sm text-[#57534e]">
          Your diet, city, and allergens are enforced on every cart mutation and checkout.
        </p>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          {error && (
            <div className="rounded-lg border border-[#fecaca] bg-[#fef2f2] px-3 py-2 text-xs text-[#b91c1c]">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="name" className="mb-1 block text-xs font-medium text-[#1c1917]">
                Full name
              </label>
              <input
                id="name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Aarav Mehta"
                className="w-full rounded-lg border border-[#d6ccc0] bg-[#faf7f2] px-3 py-2 text-sm text-[#1c1917]"
              />
            </div>
            <div>
              <label htmlFor="email" className="mb-1 block text-xs font-medium text-[#1c1917]">
                Email
              </label>
              <input
                id="email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="aarav@example.com"
                className="w-full rounded-lg border border-[#d6ccc0] bg-[#faf7f2] px-3 py-2 text-sm text-[#1c1917]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="password" className="mb-1 block text-xs font-medium text-[#1c1917]">
                Password
              </label>
              <input
                id="password"
                type="password"
                required
                minLength={6}
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Min 6 characters"
                className="w-full rounded-lg border border-[#d6ccc0] bg-[#faf7f2] px-3 py-2 text-sm text-[#1c1917]"
              />
            </div>
            <div>
              <label htmlFor="budget" className="mb-1 block text-xs font-medium text-[#1c1917]">
                Default budget (₹)
              </label>
              <input
                id="budget"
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

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="city" className="mb-1 block text-xs font-medium text-[#1c1917]">
                City
              </label>
              <select
                id="city"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                className="w-full rounded-lg border border-[#d6ccc0] bg-[#faf7f2] px-3 py-2 text-sm text-[#1c1917]"
              >
                {CITIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="address" className="mb-1 block text-xs font-medium text-[#1c1917]">
                Delivery address
              </label>
              <input
                id="address"
                type="text"
                required
                minLength={3}
                value={addressText}
                onChange={(e) => setAddressText(e.target.value)}
                placeholder="Indiranagar 100ft Rd"
                className="w-full rounded-lg border border-[#d6ccc0] bg-[#faf7f2] px-3 py-2 text-sm text-[#1c1917]"
              />
            </div>
          </div>

          <div>
            <span className="mb-1.5 block text-xs font-medium text-[#1c1917]">Diet</span>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {DIET_VALUES.map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDiet(d)}
                  className={`rounded-lg border px-2.5 py-2 text-xs font-medium capitalize transition-colors ${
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
              Allergens to block (optional)
            </span>
            <div className="flex flex-wrap gap-1.5">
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

          <button
            type="submit"
            disabled={loading}
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#c2410c] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#9a3412] disabled:opacity-50"
          >
            {loading ? "Creating account…" : "Create account"}
            <ArrowRight className="h-4 w-4" />
          </button>
        </form>

        <p className="mt-5 text-center text-xs text-[#57534e]">
          Already have an account?{" "}
          <Link href="/login" className="font-semibold text-[#c2410c] hover:underline">
            Sign in
          </Link>
        </p>
      </div>
    </main>
  );
}
