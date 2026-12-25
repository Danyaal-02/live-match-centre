import type { InningsSummary } from "../../types";

export function InningsSummaryCard({ summary }: { summary: InningsSummary }) {
  return (
    <div className="mt-4 rounded-xl border border-emerald-400/20 bg-pitch-800/70 p-3">
      <p className="text-xs font-semibold uppercase tracking-wider text-emerald-300">
        Innings {summary.innings} Summary (Cycle {summary.cycleId})
      </p>
      <ul className="mt-1.5 list-disc space-y-1 pl-4 text-xs text-emerald-50/90 sm:text-sm">
        {summary.highlights.slice(0, 3).map((highlight, idx) => (
          <li key={idx}>{highlight}</li>
        ))}
      </ul>
    </div>
  );
}
