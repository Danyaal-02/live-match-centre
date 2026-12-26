"use client";

import { useAuthContext } from "../../context/AuthContext";
import {
  formatBallBadgeTone,
  formatBallOutcomeLabel,
  formatRunRate,
} from "../../lib/format";
import type { BallRecord, ConnectionState, MatchRecord } from "../../types";
import { ConnectionBadge } from "../layout/ConnectionBadge";
import { OfflineBanner } from "../layout/OfflineBanner";
import { AdminControls } from "./AdminControls";
import { CycleBanner } from "./CycleBanner";
import { InningsSummaryCard } from "./InningsSummaryCard";
import { WicketAlertsToggle } from "./WicketAlertsToggle";

interface ScoreboardProps {
  match: MatchRecord;
  balls: BallRecord[];
  connectionState: ConnectionState;
  isShowingOfflineCache: boolean;
  offlineSavedAt: string | null;
  onRetry: () => void;
}

export function Scoreboard({
  match,
  balls,
  connectionState,
  isShowingOfflineCache,
  offlineSavedAt,
  onRetry,
}: ScoreboardProps) {
  const { session } = useAuthContext();
  const recentSix = balls.slice(-6);
  const latestSummary = match.inningsSummaries[match.inningsSummaries.length - 1] ?? null;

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

        <div className="flex flex-wrap items-center gap-2">
          <WicketAlertsToggle matchId={match.matchId} />
          <ConnectionBadge connectionState={connectionState} onRetry={onRetry} />
        </div>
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

      {session?.user.role === "admin" && <AdminControls matchId={match.matchId} />}
    </section>
  );
}
