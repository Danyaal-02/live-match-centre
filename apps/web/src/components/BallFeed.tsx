"use client";

import type { BallRecord } from "@/lib/types";

interface BallFeedProps {
  balls: BallRecord[];
  isLoading: boolean;
}

function outcomeChip(ball: BallRecord): { label: string; className: string } {
  if (ball.isWicket) return { label: "W", className: "bg-rose-600 text-white" };
  if (ball.runsOffBat === 6) return { label: "6", className: "bg-violet-500 text-white" };
  if (ball.runsOffBat === 4) return { label: "4", className: "bg-emerald-500 text-pitch-950" };
  if (ball.extras.type === "wide") {
    return { label: `${ball.totalRuns}wd`, className: "bg-amber-500 text-pitch-950" };
  }
  if (ball.extras.type === "noball") {
    return { label: `${ball.totalRuns}nb`, className: "bg-amber-500 text-pitch-950" };
  }
  if (ball.extras.type === "bye" || ball.extras.type === "legbye") {
    return {
      label: `${ball.extras.runs}${ball.extras.type === "bye" ? "b" : "lb"}`,
      className: "bg-sky-500/80 text-white",
    };
  }
  return { label: String(ball.totalRuns), className: "bg-white/10 text-emerald-50" };
}

export function BallFeed({ balls, isLoading }: BallFeedProps) {
  const reversed = [...balls].reverse();

  return (
    <section
      aria-label="Ball by ball feed"
      className="rounded-2xl border border-white/10 bg-pitch-900/80 p-4"
    >
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-sm font-bold uppercase tracking-wider text-emerald-200">
          Ball-by-Ball Feed
        </h2>
        <span className="text-xs text-emerald-200/60 tabular-nums">{balls.length} balls</span>
      </div>

      {isLoading ? (
        <div className="space-y-2.5" aria-busy="true" aria-label="Loading ball feed">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-16 animate-pulse rounded-xl bg-white/5" />
          ))}
        </div>
      ) : reversed.length === 0 ? (
        <p className="rounded-xl border border-dashed border-white/15 p-6 text-center text-sm text-emerald-200/60">
          No deliveries yet in this cycle. Live updates will appear here automatically.
        </p>
      ) : (
        <ul className="max-h-[460px] space-y-2.5 overflow-y-auto pr-1" aria-live="polite">
          {reversed.map((ball) => {
            const chip = outcomeChip(ball);
            const overLabel =
              ball.ballInOver !== null
                ? `${ball.over - 1}.${ball.ballInOver}`
                : ball.scoreSnapshot.oversDisplay;
            return (
              <li
                key={ball.seq}
                className="flex items-start gap-3 rounded-xl border border-white/5 bg-pitch-800/50 p-3"
              >
                <div className="flex flex-col items-center gap-1">
                  <span
                    className={`inline-flex h-8 min-w-[2.25rem] items-center justify-center rounded-lg px-1.5 text-xs font-black tabular-nums ${chip.className}`}
                  >
                    {chip.label}
                  </span>
                  <span className="text-[11px] font-medium text-emerald-200/60 tabular-nums">
                    {overLabel}
                  </span>
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-white">
                      {ball.bowler} to {ball.batter}
                    </p>
                    <span className="text-[11px] text-emerald-200/60 tabular-nums">
                      #{ball.seq} &middot; {ball.scoreSnapshot.runs}/{ball.scoreSnapshot.wickets}
                    </span>
                  </div>
                  <p className="mt-1 text-sm leading-snug text-emerald-50/90">
                    {ball.commentary ??
                      (ball.isWicket
                        ? `WICKET (${ball.wicketType?.replace("_", " ") ?? "out"})!`
                        : `${ball.totalRuns} run${ball.totalRuns === 1 ? "" : "s"} scored.`)}
                  </p>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
