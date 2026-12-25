"use client";

import { useState } from "react";
import { ApiError, simulateMatchAction } from "@/lib/api";
import type { AuthSession, BallRecord, ConnectionState, MatchRecord } from "@/lib/types";

interface ScoreboardProps {
  match: MatchRecord;
  balls: BallRecord[];
  connectionState: ConnectionState;
  isShowingOfflineCache: boolean;
  offlineSavedAt: string | null;
  session: AuthSession | null;
  onRetry: () => void;
}

const CONNECTION_META: Record<ConnectionState, { label: string; className: string }> = {
  connecting: {
    label: "Connecting",
    className: "border-amber-400/40 bg-amber-500/10 text-amber-200",
  },
  live: {
    label: "Live",
    className: "border-emerald-400/50 bg-emerald-500/15 text-emerald-200",
  },
  reconnecting: {
    label: "Reconnecting",
    className: "border-amber-400/50 bg-amber-500/15 text-amber-200",
  },
  offline: {
    label: "Offline",
    className: "border-rose-400/40 bg-rose-500/10 text-rose-200",
  },
};

function ballBadgeLabel(ball: BallRecord): string {
  if (ball.isWicket) return "W";
  if (ball.extras.type === "wide") return `${ball.totalRuns}wd`;
  if (ball.extras.type === "noball") return `${ball.totalRuns}nb`;
  if (ball.extras.type === "bye") return `${ball.extras.runs}b`;
  if (ball.extras.type === "legbye") return `${ball.extras.runs}lb`;
  return String(ball.totalRuns);
}

function ballBadgeClass(ball: BallRecord): string {
  if (ball.isWicket) return "bg-rose-600 text-white";
  if (ball.runsOffBat === 6) return "bg-violet-500 text-white";
  if (ball.runsOffBat === 4) return "bg-emerald-500 text-pitch-950";
  if (ball.extras.type === "wide" || ball.extras.type === "noball") {
    return "bg-amber-500/90 text-pitch-950";
  }
  return "bg-white/10 text-emerald-50";
}

export function Scoreboard({
  match,
  balls,
  connectionState,
  isShowingOfflineCache,
  offlineSavedAt,
  session,
  onRetry,
}: ScoreboardProps) {
  const [adminBusy, setAdminBusy] = useState(false);
  const [adminMessage, setAdminMessage] = useState<string | null>(null);
  const conn = CONNECTION_META[connectionState];
  const recentSix = balls.slice(-6);
  const latestSummary = match.inningsSummaries[match.inningsSummaries.length - 1] ?? null;

  const isAdmin = session?.user.role === "admin";

  const handleSimulate = async (action: "next" | "start" | "stop") => {
    if (!session) return;
    setAdminBusy(true);
    setAdminMessage(null);
    try {
      await simulateMatchAction(match.matchId, session.token, action);
      setAdminMessage(
        action === "next"
          ? "Advanced 1 ball."
          : action === "start"
            ? "Simulator resumed cluster-wide."
            : "Simulator paused cluster-wide.",
      );
    } catch (err) {
      setAdminMessage(err instanceof ApiError ? err.message : "Action failed");
    } finally {
      setAdminBusy(false);
    }
  };

  return (
    <section
      aria-label="Live scoreboard"
      className="rounded-2xl border border-emerald-400/20 bg-pitch-900/90 p-4 shadow-xl sm:p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-emerald-300/80">
            {match.title} &middot; Cycle {match.currentCycleId}
          </p>
          <h1 className="mt-1 text-lg font-bold text-white sm:text-xl">
            {match.teams.a} <span className="text-emerald-400/60">vs</span> {match.teams.b}
          </h1>
        </div>

        <div className="flex items-center gap-2">
          <span
            role="status"
            aria-live="polite"
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold ${conn.className}`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                connectionState === "live"
                  ? "animate-pulse bg-emerald-400"
                  : connectionState === "offline"
                    ? "bg-rose-400"
                    : "bg-amber-400"
              }`}
              aria-hidden="true"
            />
            {conn.label}
          </span>
          {(connectionState === "reconnecting" || connectionState === "offline") && (
            <button
              type="button"
              onClick={onRetry}
              className="rounded-full border border-white/15 bg-white/5 px-2.5 py-1 text-xs font-medium text-emerald-100 hover:bg-white/10"
            >
              Retry
            </button>
          )}
        </div>
      </div>

      {isShowingOfflineCache && (
        <div
          role="alert"
          className="mt-3 rounded-xl border border-amber-400/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-100"
        >
          Offline mode — showing cached scorecard
          {offlineSavedAt ? ` saved ${new Date(offlineSavedAt).toLocaleTimeString()}` : ""}.
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-end justify-between gap-4">
        <div aria-live="polite">
          <p className="text-xs uppercase tracking-wider text-emerald-200/70">
            {match.battingTeam} &middot; Innings {match.innings}
          </p>
          <p className="mt-0.5 text-4xl font-black tracking-tight text-white tabular-nums sm:text-5xl">
            {match.score.runs}/{match.score.wickets}
          </p>
          <p className="mt-1 text-sm font-medium text-emerald-200/90 tabular-nums">
            {match.score.oversDisplay} overs &middot; RR {match.score.runRate.toFixed(2)}
            {match.target !== null && (
              <span className="ml-2 rounded-md bg-emerald-500/15 px-2 py-0.5 text-xs font-semibold text-emerald-200">
                Target {match.target} (Need {Math.max(0, match.target - match.score.runs)})
              </span>
            )}
          </p>
        </div>

        <div className="flex flex-col items-start gap-1.5 sm:items-end">
          <span className="text-[11px] font-medium uppercase tracking-wider text-emerald-200/60">
            Recent balls
          </span>
          <div className="flex flex-wrap gap-1.5" aria-label="Last 6 deliveries">
            {recentSix.length === 0 ? (
              <span className="text-xs text-emerald-200/50">Waiting for first ball…</span>
            ) : (
              recentSix.map((ball) => (
                <span
                  key={ball.seq}
                  title={`Over ${ball.over}: ${ball.batter} off ${ball.bowler}`}
                  className={`inline-flex h-8 min-w-[2rem] items-center justify-center rounded-full px-1.5 text-xs font-bold tabular-nums ${ballBadgeClass(ball)}`}
                >
                  {ballBadgeLabel(ball)}
                </span>
              ))
            )}
          </div>
        </div>
      </div>

      {latestSummary && (
        <div className="mt-4 rounded-xl border border-emerald-400/20 bg-pitch-800/70 p-3">
          <p className="text-xs font-semibold uppercase tracking-wider text-emerald-300">
            Innings {latestSummary.innings} Summary (Cycle {latestSummary.cycleId})
          </p>
          <ul className="mt-1.5 list-disc space-y-1 pl-4 text-xs text-emerald-50/90 sm:text-sm">
            {latestSummary.highlights.slice(0, 3).map((highlight, idx) => (
              <li key={idx}>{highlight}</li>
            ))}
          </ul>
        </div>
      )}

      {isAdmin && (
        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-white/10 pt-3">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-amber-300">
            Admin
          </span>
          <button
            type="button"
            disabled={adminBusy}
            onClick={() => void handleSimulate("next")}
            className="rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-pitch-950 hover:bg-emerald-400 disabled:opacity-50"
          >
            Next Ball
          </button>
          <button
            type="button"
            disabled={adminBusy}
            onClick={() => void handleSimulate("start")}
            className="rounded-lg border border-emerald-400/30 bg-emerald-500/10 px-3 py-1.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/20 disabled:opacity-50"
          >
            Resume Auto
          </button>
          <button
            type="button"
            disabled={adminBusy}
            onClick={() => void handleSimulate("stop")}
            className="rounded-lg border border-rose-400/30 bg-rose-500/10 px-3 py-1.5 text-xs font-semibold text-rose-200 hover:bg-rose-500/20 disabled:opacity-50"
          >
            Pause Auto
          </button>
          {adminMessage && (
            <span className="text-xs text-emerald-200/80" role="status">
              {adminMessage}
            </span>
          )}
        </div>
      )}
    </section>
  );
}
