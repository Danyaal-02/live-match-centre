"use client";

import { useState } from "react";
import { ApiError } from "../../lib/api/client";
import { simulateMatchAction } from "../../lib/api/matches.api";
import {
  formatBallBadgeTone,
  formatBallOutcomeLabel,
  formatRunRate,
} from "../../lib/format";
import type { AuthSession, BallRecord, ConnectionState, MatchRecord } from "../../types";
import { ConnectionBadge } from "../layout/ConnectionBadge";
import { OfflineBanner } from "../layout/OfflineBanner";
import { CycleBanner } from "./CycleBanner";
import { InningsSummaryCard } from "./InningsSummaryCard";

interface ScoreboardProps {
  match: MatchRecord;
  balls: BallRecord[];
  connectionState: ConnectionState;
  isShowingOfflineCache: boolean;
  offlineSavedAt: string | null;
  session: AuthSession | null;
  onRetry: () => void;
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
          <CycleBanner title={match.title} cycleId={match.currentCycleId} />
          <h1 className="mt-1 text-lg font-bold text-white sm:text-xl">
            {match.teams.a} <span className="text-emerald-400/60">vs</span> {match.teams.b}
          </h1>
        </div>

        <ConnectionBadge connectionState={connectionState} onRetry={onRetry} />
      </div>

      {isShowingOfflineCache && <OfflineBanner savedAt={offlineSavedAt} />}

      <div className="mt-4 flex flex-wrap items-end justify-between gap-4">
        <div aria-live="polite">
          <p className="text-xs uppercase tracking-wider text-emerald-200/70">
            {match.battingTeam} &middot; Innings {match.innings}
          </p>
          <p className="mt-0.5 text-4xl font-black tracking-tight text-white tabular-nums sm:text-5xl">
            {match.score.runs}/{match.score.wickets}
          </p>
          <p className="mt-1 text-sm font-medium text-emerald-200/90 tabular-nums">
            {match.score.oversDisplay} overs &middot; RR {formatRunRate(match.score.runRate)}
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
                  className={`inline-flex h-8 min-w-[2rem] items-center justify-center rounded-full px-1.5 text-xs font-bold tabular-nums ${formatBallBadgeTone(ball, "scoreboard")}`}
                >
                  {formatBallOutcomeLabel(ball)}
                </span>
              ))
            )}
          </div>
        </div>
      </div>

      {latestSummary && <InningsSummaryCard summary={latestSummary} />}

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
