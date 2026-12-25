import type { ButtonHTMLAttributes } from "react";

export type ButtonVariant = "primary" | "secondary" | "danger" | "ghost";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary: "bg-emerald-500 text-pitch-950 hover:bg-emerald-400 disabled:opacity-50",
  secondary:
    "border border-white/15 bg-white/5 text-emerald-100 hover:bg-white/10 disabled:opacity-50",
  danger:
    "border border-rose-400/30 bg-rose-500/10 text-rose-200 hover:bg-rose-500/20 disabled:opacity-50",
  ghost: "text-emerald-100/75 hover:bg-white/5",
};

export function Button({ variant = "primary", className = "", type = "button", ...props }: ButtonProps) {
  return (
    <button
      type={type}
      className={`rounded-xl px-4 py-2 text-xs font-semibold transition ${VARIANT_CLASSES[variant]} ${className}`}
      {...props}
    />
  );
}
