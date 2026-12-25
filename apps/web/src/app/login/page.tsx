"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useAuth } from "@/hooks/useAuth";
import { loginUser, signupUser } from "@/lib/api/auth.api";
import { ApiError } from "@/lib/api/client";

export default function LoginPage() {
  const router = useRouter();
  const { signIn } = useAuth();
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    setError(null);

    try {
      const session =
        mode === "signup"
          ? await signupUser({ name: name.trim(), email: email.trim(), password })
          : await loginUser({ email: email.trim(), password });
      signIn(session);
      router.push("/matches/demo");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Authentication failed. Please retry.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-4 py-10">
      <Link href="/" className="mb-6 flex items-center justify-center gap-2 text-white">
        <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500 text-base font-black text-pitch-950">
          K
        </span>
        <span className="text-xl font-extrabold tracking-tight">Krikbuzz Live</span>
      </Link>

      <main className="rounded-2xl border border-white/10 bg-pitch-900/90 p-6 shadow-2xl">
        <div
          role="tablist"
          aria-label="Authentication mode"
          className="grid grid-cols-2 gap-1 rounded-xl border border-white/10 bg-pitch-800 p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === "login"}
            onClick={() => {
              setMode("login");
              setError(null);
            }}
            className={`rounded-lg py-2 text-xs font-bold transition ${
              mode === "login" ? "bg-emerald-500 text-pitch-950" : "text-emerald-100/75"
            }`}
          >
            Sign In
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "signup"}
            onClick={() => {
              setMode("signup");
              setError(null);
            }}
            className={`rounded-lg py-2 text-xs font-bold transition ${
              mode === "signup" ? "bg-emerald-500 text-pitch-950" : "text-emerald-100/75"
            }`}
          >
            Create Account
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-5 space-y-4">
          {mode === "signup" && (
            <div>
              <label htmlFor="auth-name" className="block text-xs font-medium text-emerald-200">
                Display name
              </label>
              <input
                id="auth-name"
                type="text"
                autoComplete="name"
                required
                maxLength={80}
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="mt-1 w-full rounded-xl border border-white/15 bg-pitch-800 px-3 py-2.5 text-sm text-white"
              />
            </div>
          )}

          <div>
            <label htmlFor="auth-email" className="block text-xs font-medium text-emerald-200">
              Email address
            </label>
            <input
              id="auth-email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="mt-1 w-full rounded-xl border border-white/15 bg-pitch-800 px-3 py-2.5 text-sm text-white"
            />
          </div>

          <div>
            <label htmlFor="auth-password" className="block text-xs font-medium text-emerald-200">
              Password
            </label>
            <input
              id="auth-password"
              type="password"
              autoComplete={mode === "signup" ? "new-password" : "current-password"}
              required
              minLength={mode === "signup" ? 8 : 1}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mt-1 w-full rounded-xl border border-white/15 bg-pitch-800 px-3 py-2.5 text-sm text-white"
            />
          </div>

          {error && (
            <p
              role="alert"
              className="rounded-lg border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200"
            >
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-xl bg-emerald-500 px-4 py-2.5 text-sm font-bold text-pitch-950 hover:bg-emerald-400 disabled:opacity-50"
          >
            {submitting
              ? "Please wait…"
              : mode === "signup"
                ? "Create Fan Account"
                : "Sign In"}
          </button>
        </form>

        <p className="mt-5 text-center text-xs text-emerald-200/60">
          Just want to watch?{" "}
          <Link href="/matches/demo" className="font-semibold text-emerald-300 hover:underline">
            Jump into the live demo match
          </Link>
        </p>
      </main>
    </div>
  );
}
