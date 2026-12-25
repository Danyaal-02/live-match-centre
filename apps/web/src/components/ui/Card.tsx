import type { HTMLAttributes } from "react";

export interface CardProps extends HTMLAttributes<HTMLElement> {
  as?: "div" | "section" | "article";
}

export function Card({ as = "section", className = "", ...props }: CardProps) {
  const Tag = as;
  return (
    <Tag
      className={`rounded-2xl border border-white/10 bg-pitch-900/80 p-4 ${className}`}
      {...props}
    />
  );
}
