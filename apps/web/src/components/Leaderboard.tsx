"use client";

import { useEffect, useState } from "react";
import { fetchLeaderboard } from "@/lib/api";
import type { LeaderboardEntry } from "@/lib/types";

interface LeaderboardProps {
  matchId: string;
  liveLeaderboard: LeaderboardEntry[] | null;
  leaderboardVersion: number;
}

export function Leaderboard({ matchId, liveLeaderboard, leaderboardVersion }: LeaderboardProps) {
  const [cycle, setCycle] = useState<"all" | "current">("all");
  const [entries, setEntries] = useState<LeaderboardEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetchLeaderboard(matchId, cycle)
      .then((rows) => {
        if (!cancelled) {
          setEntries(rows);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setError("Could not load leaderboard.");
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
  }, [matchId, cycle, leaderboardVersion]);

  useEffect(() => {
    if (cycle === "all" && liveLeaderboard) {
      setEntries(liveLeaderboard);
      setLoading(false);
    }
  }, [cycle, liveLeaderboard]);

  return (
    <section
      aria-label="Prediction leaderboard"
      className="rounded-2xl border border-white/10 bg-pitch-900/80 p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-bold uppercase tracking-wider text-emerald-200">
          Leaderboard
        </h2>
        <div
          role="group"
          aria-label="Leaderboard cycle filter"
          className="inline-flex rounded-lg border border-white/10 bg-pitch-800 p-0.5 text-xs"
        >
          <button
            type="button"
            aria-pressed={cycle === "all"}
            onClick={() => setCycle("all")}
            className={`rounded-md px-2.5 py-1 font-medium transition ${
              cycle === "all" ? "bg-emerald-500 text-pitch-950" : "text-emerald-100/70"
            }`}
          >
            All Cycles
          </button>
          <button
            type="button"
            aria-pressed={cycle === "current"}
            onClick={() => setCycle("current")}
            className={`rounded-md px-2.5 py-1 font-medium transition ${
              cycle === "current" ? "bg-emerald-500 text-pitch-950" : "text-emerald-100/70"
            }`}
          >
            Current Cycle
          </button>
        </div>
      </div>

      {loading ? (
        <div className="mt-3 space-y-2" aria-busy="true">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-9 animate-pulse rounded-lg bg-white/5" />
          ))}
        </div>
      ) : error ? (
        <p role="alert" className="mt-3 rounded-lg bg-rose-500/10 p-3 text-xs text-rose-200">
          {error}
        </p>
      ) : entries.length === 0 ? (
        <p className="mt-3 rounded-xl border border-dashed border-white/15 p-4 text-center text-xs text-emerald-200/60">
          No scored predictions yet. Make a pick before the next over begins!
        </p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-white/10 text-[11px] uppercase tracking-wider text-emerald-200/60">
                <th className="py-2 pr-2">#</th>
                <th className="py-2 pr-2">Fan</th>
                <th className="py-2 pr-2 text-right">Exact</th>
                <th className="py-2 text-right">Pts</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {entries.map((entry, idx) => (
                <tr key={entry.userId}>
                  <td className="py-2 pr-2 text-xs text-emerald-200/70 tabular-nums">{idx + 1}</td>
                  <td className="py-2 pr-2 font-medium text-white">{entry.name}</td>
                  <td className="py-2 pr-2 text-right text-xs text-emerald-200/80 tabular-nums">
                    {entry.exactHits}
                  </td>
                  <td className="py-2 text-right font-bold text-emerald-300 tabular-nums">
                    {entry.points}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
