"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { fetchMatches } from "@/lib/api";
import { clearStoredSession, getStoredSession } from "@/lib/auth";
import type { AuthSession, MatchRecord } from "@/lib/types";

export default function HomePage() {
  const [matches, setMatches] = useState<MatchRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [session, setSession] = useState<AuthSession | null>(null);

  useEffect(() => {
    setSession(getStoredSession());
    let cancelled = false;
    fetchMatches()
      .then((rows) => {
        if (!cancelled) {
          setMatches(rows);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setError("Could not reach the match server. You can still open the cached demo match.");
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const handleSignOut = () => {
    clearStoredSession();
    setSession(null);
  };

  return (
    <div className="mx-auto max-w-4xl px-4 pb-16 pt-6 sm:px-6">
      <header className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500 text-base font-black text-pitch-950">
            K
          </span>
          <div>
            <h1 className="text-lg font-extrabold tracking-tight text-white">Krikbuzz Live</h1>
            <p className="text-xs text-emerald-200/70">Real-time cricket match centre</p>
          </div>
        </div>

        <nav aria-label="Account navigation">
          {session ? (
            <div className="flex items-center gap-2 text-xs">
              <span className="hidden text-emerald-200/80 sm:inline">{session.user.name}</span>
              <button
                type="button"
                onClick={handleSignOut}
                className="rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 font-medium text-emerald-100 hover:bg-white/10"
              >
                Sign out
              </button>
            </div>
          ) : (
            <Link
              href="/login"
              className="rounded-lg bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-pitch-950 hover:bg-emerald-400"
            >
              Sign in
            </Link>
          )}
        </nav>
      </header>

      <main className="mt-8 space-y-5">
        <div className="rounded-2xl border border-emerald-400/20 bg-pitch-900/80 p-5 sm:p-6">
          <h2 className="text-xl font-bold text-white sm:text-2xl">Live Matches</h2>
          <p className="mt-1 text-sm text-emerald-100/75">
            Sub-second ball updates, zero-loss reconnect replay, over predictions, moderated fan
            chat, and grounded AI Q&amp;A with voice input.
          </p>
        </div>

        {error && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-400/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-100"
          >
            <span>{error}</span>
            <Link
              href="/matches/demo"
              className="rounded-lg bg-amber-400/20 px-3 py-1 font-semibold text-amber-100 hover:bg-amber-400/30"
            >
              Open demo
            </Link>
          </div>
        )}

        {loading ? (
          <div className="space-y-3" aria-busy="true">
            <div className="h-28 animate-pulse rounded-2xl bg-white/5" />
          </div>
        ) : matches.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-white/15 p-8 text-center">
            <p className="text-sm text-emerald-100/70">No active matches returned yet.</p>
            <Link
              href="/matches/demo"
              className="mt-3 inline-flex rounded-xl bg-emerald-500 px-4 py-2 text-xs font-bold text-pitch-950 hover:bg-emerald-400"
            >
              Open Demo Match
            </Link>
          </div>
        ) : (
          <ul className="grid gap-4 sm:grid-cols-2">
            {matches.map((match) => (
              <li key={match.matchId}>
                <Link
                  href={`/matches/${encodeURIComponent(match.matchId)}`}
                  className="block rounded-2xl border border-white/10 bg-pitch-900/85 p-5 transition hover:border-emerald-400/50 hover:bg-pitch-800/80"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold uppercase tracking-wider text-emerald-300/80">
                      {match.title}
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/40 bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold uppercase text-emerald-200">
                      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
                      {match.status.replace("_", " ")}
                    </span>
                  </div>

                  <p className="mt-3 text-lg font-bold text-white">
                    {match.teams.a} <span className="text-emerald-400/60">vs</span> {match.teams.b}
                  </p>

                  <div className="mt-2 flex items-baseline justify-between gap-2">
                    <p className="text-2xl font-black text-white tabular-nums">
                      {match.score.runs}/{match.score.wickets}
                      <span className="ml-2 text-sm font-medium text-emerald-200/75">
                        ({match.score.oversDisplay} ov)
                      </span>
                    </p>
                    <span className="text-xs font-semibold text-emerald-300">Open Centre &rarr;</span>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </main>
    </div>
  );
}
