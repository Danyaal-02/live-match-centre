"use client";

import Link from "next/link";
import type { AuthSession } from "../../types";

export function NavBar({
  session,
  onSignOut,
  showAdminBadge = false,
}: {
  session: AuthSession | null;
  onSignOut: () => void;
  showAdminBadge?: boolean;
}) {
  return (
    <nav aria-label="Account navigation" className="flex items-center gap-2 text-xs">
      {session ? (
        <>
          <span className="hidden text-emerald-200/80 sm:inline">
            {session.user.name}
            {showAdminBadge && session.user.role === "admin" && (
              <span className="ml-1 rounded bg-amber-400/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-300">
                ADMIN
              </span>
            )}
          </span>
          <button
            type="button"
            onClick={onSignOut}
            className="rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 font-medium text-emerald-100 hover:bg-white/10"
          >
            Sign out
          </button>
        </>
      ) : (
        <Link
          href="/login"
          className="rounded-lg bg-emerald-500 px-3.5 py-1.5 font-semibold text-pitch-950 hover:bg-emerald-400"
        >
          Sign in
        </Link>
      )}
    </nav>
  );
}
