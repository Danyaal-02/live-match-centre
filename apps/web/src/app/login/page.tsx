"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { useForm, type Resolver } from "react-hook-form";
import { Button } from "@/components/ui/Button";
import { useAuth } from "@/hooks/useAuth";
import { loginUser, signupUser } from "@/lib/api/auth.api";
import { ApiError } from "@/lib/api/client";
import { loginFormSchema, signupFormSchema } from "@/lib/schemas";

interface AuthFormFields {
  name?: string;
  email: string;
  password: string;
}

export default function LoginPage() {
  const router = useRouter();
  const { signIn } = useAuth();
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [apiError, setApiError] = useState<string | null>(null);

  const resolver = useMemo<Resolver<AuthFormFields>>(
    () =>
      (mode === "signup"
        ? zodResolver(signupFormSchema)
        : zodResolver(loginFormSchema)) as Resolver<AuthFormFields>,
    [mode],
  );

  const form = useForm<AuthFormFields>({
    resolver,
    defaultValues: { name: "", email: "", password: "" },
  });

  const authMutation = useMutation({
    mutationFn: async (values: AuthFormFields) => {
      if (mode === "signup") {
        return signupUser({
          name: (values.name ?? "").trim(),
          email: values.email.trim(),
          password: values.password,
        });
      }
      return loginUser({ email: values.email.trim(), password: values.password });
    },
    onMutate: () => setApiError(null),
    onSuccess: (session) => {
      signIn(session);
      router.push("/matches/demo");
    },
    onError: (err) => {
      setApiError(err instanceof ApiError ? err.message : "Authentication failed. Please retry.");
    },
  });

  const switchMode = (nextMode: "login" | "signup") => {
    setMode(nextMode);
    setApiError(null);
    form.clearErrors();
  };

  const firstFieldError =
    form.formState.errors.name?.message ??
    form.formState.errors.email?.message ??
    form.formState.errors.password?.message ??
    null;
  const errorMessage = apiError ?? firstFieldError;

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
            onClick={() => switchMode("login")}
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
            onClick={() => switchMode("signup")}
            className={`rounded-lg py-2 text-xs font-bold transition ${
              mode === "signup" ? "bg-emerald-500 text-pitch-950" : "text-emerald-100/75"
            }`}
          >
            Create Account
          </button>
        </div>

        <form
          onSubmit={form.handleSubmit((values) => authMutation.mutate(values))}
          noValidate
          className="mt-5 space-y-4"
        >
          {mode === "signup" && (
            <div>
              <label htmlFor="auth-name" className="block text-xs font-medium text-emerald-200">
                Display name
              </label>
              <input
                id="auth-name"
                type="text"
                autoComplete="name"
                maxLength={80}
                aria-invalid={Boolean(form.formState.errors.name)}
                {...form.register("name")}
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
              aria-invalid={Boolean(form.formState.errors.email)}
              {...form.register("email")}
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
              aria-invalid={Boolean(form.formState.errors.password)}
              {...form.register("password")}
              className="mt-1 w-full rounded-xl border border-white/15 bg-pitch-800 px-3 py-2.5 text-sm text-white"
            />
          </div>

          {errorMessage && (
            <p
              role="alert"
              className="rounded-lg border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200"
            >
              {errorMessage}
            </p>
          )}

          <Button
            type="submit"
            disabled={authMutation.isPending}
            className="w-full py-2.5 text-sm font-bold"
          >
            {authMutation.isPending
              ? "Please wait…"
              : mode === "signup"
                ? "Create Fan Account"
                : "Sign In"}
          </Button>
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
