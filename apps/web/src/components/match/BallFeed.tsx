"use client";

import type { BallRecord } from "../../types";
import { Card } from "../ui/Card";
import { Skeleton } from "../ui/Skeleton";
import { BallItem } from "./BallItem";

interface BallFeedProps {
  balls: BallRecord[];
  isLoading: boolean;
}

export function BallFeed({ balls, isLoading }: BallFeedProps) {
  const reversed = [...balls].reverse();

  return (
    <Card aria-label="Ball by ball feed">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-sm font-bold uppercase tracking-wider text-emerald-200">
          Ball-by-Ball Feed
        </h2>
        <span className="text-xs text-emerald-200/60 tabular-nums">{balls.length} balls</span>
      </div>

      {isLoading ? (
        <div className="space-y-2.5" aria-busy="true" aria-label="Loading ball feed">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-16" />
          ))}
        </div>
      ) : reversed.length === 0 ? (
        <p className="rounded-xl border border-dashed border-white/15 p-6 text-center text-sm text-emerald-200/60">
          No deliveries yet in this cycle. Live updates will appear here automatically.
        </p>
      ) : (
        <ul className="max-h-[460px] space-y-2.5 overflow-y-auto pr-1" aria-live="polite">
          {reversed.map((ball) => (
            <BallItem key={ball.seq} ball={ball} />
          ))}
        </ul>
      )}
    </Card>
  );
}
