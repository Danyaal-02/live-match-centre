import {
  formatBallBadgeTone,
  formatBallOutcomeLabel,
  formatOverLabel,
} from "../../lib/format";
import type { BallRecord } from "../../types";

export function BallItem({ ball }: { ball: BallRecord }) {
  const label = formatBallOutcomeLabel(ball);
  const tone = formatBallBadgeTone(ball, "feed");
  const overLabel = formatOverLabel(ball);

  return (
    <li className="flex items-start gap-3 rounded-xl border border-white/5 bg-pitch-800/50 p-3">
      <div className="flex flex-col items-center gap-1">
        <span
          className={`inline-flex h-8 min-w-[2.25rem] items-center justify-center rounded-lg px-1.5 text-xs font-black tabular-nums ${tone}`}
        >
          {label}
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
}
