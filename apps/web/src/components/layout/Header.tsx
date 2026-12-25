"use client";

import Link from "next/link";
import type { AuthSession } from "../../types";
import { NavBar } from "./NavBar";

export function Header({
  session,
  onSignOut,
  subtitle,
  showAdminBadge = false,
  compact = false,
}: {
  session: AuthSession | null;
  onSignOut: () => void;
  subtitle?: string;
  showAdminBadge?: boolean;
  compact?: boolean;
}) {
  return (
    <header className={`flex items-center justify-between gap-3 ${compact ? "mb-4" : ""}`}>
      <Link href="/" className={`flex items-center text-white ${compact ? "gap-2" : "gap-2.5"}`}>
        <span
          className={`inline-flex items-center justify-center bg-emerald-500 font-black text-pitch-950 ${
            compact ? "h-8 w-8 rounded-lg text-sm" : "h-9 w-9 rounded-xl text-base"
          }`}
        >
          K
        </span>
        <div>
          <span
            className={`block font-extrabold tracking-tight text-white ${
              compact ? "text-base" : "text-lg"
            }`}
          >
            Krikbuzz Live
          </span>
          {subtitle && <p className="text-xs text-emerald-200/70">{subtitle}</p>}
        </div>
      </Link>

      <NavBar session={session} onSignOut={onSignOut} showAdminBadge={showAdminBadge} />
    </header>
  );
}
