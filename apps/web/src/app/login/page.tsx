"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, UtensilsCrossed } from "lucide-react";
import { setStoredToken, twiggyApi } from "@/lib/api";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await twiggyApi.login({ email: email.trim(), password });
      setStoredToken(res.token);
      router.replace("/");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not sign in.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-canvas px-4 py-12">
      <div className="w-full max-w-md rounded-2xl border border-[#e7e0d6] bg-white p-8 shadow-[0_8px_30px_rgba(28,25,23,0.06)]">
        <div className="flex items-center gap-2.5">
          <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-[#c2410c] text-white">
            <UtensilsCrossed className="h-4 w-4" />
          </span>
          <span className="font-serif text-2xl font-medium tracking-tight text-[#1c1917]">
            Twiggy
          </span>
        </div>

        <h1 className="mt-6 font-serif text-3xl font-medium tracking-tight text-[#1c1917]">
          Welcome back
        </h1>
        <p className="mt-1.5 text-sm text-[#57534e]">
          Sign in to order with Genie — your safety-checked food assistant.
        </p>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          {error && (
            <div className="rounded-lg border border-[#fecaca] bg-[#fef2f2] px-3 py-2 text-xs text-[#b91c1c]">
              {error}
            </div>
          )}

          <div>
            <label htmlFor="email" className="mb-1 block text-xs font-medium text-[#1c1917]">
              Email address
            </label>
            <input
              id="email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              className="w-full rounded-lg border border-[#d6ccc0] bg-[#faf7f2] px-3.5 py-2.5 text-sm text-[#1c1917] placeholder:text-[#78716c]"
            />
          </div>

          <div>
            <label htmlFor="password" className="mb-1 block text-xs font-medium text-[#1c1917]">
              Password
            </label>
            <input
              id="password"
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="w-full rounded-lg border border-[#d6ccc0] bg-[#faf7f2] px-3.5 py-2.5 text-sm text-[#1c1917] placeholder:text-[#78716c]"
            />
          </div>

          <button
            type="submit"
            disabled={loading}
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#c2410c] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#9a3412] disabled:opacity-50"
          >
            {loading ? "Signing in…" : "Sign in"}
            <ArrowRight className="h-4 w-4" />
          </button>
        </form>

        <p className="mt-6 text-center text-xs text-[#57534e]">
          New to Twiggy?{" "}
          <Link href="/signup" className="font-semibold text-[#c2410c] hover:underline">
            Create an account
          </Link>
        </p>
      </div>
    </main>
  );
}
