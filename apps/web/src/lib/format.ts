import type { BallRecord } from "../types";

export const BASE_BACKOFF_MS = 500;
export const MAX_BACKOFF_MS = 15_000;

export function formatOverLabel(ball: Pick<BallRecord, "over" | "ballInOver" | "scoreSnapshot">): string {
  return ball.ballInOver !== null
    ? `${ball.over - 1}.${ball.ballInOver}`
    : ball.scoreSnapshot.oversDisplay;
}

export function formatBallOutcomeLabel(ball: Pick<BallRecord, "isWicket" | "extras" | "totalRuns">): string {
  if (ball.isWicket) return "W";
  if (ball.extras.type === "wide") return `${ball.totalRuns}wd`;
  if (ball.extras.type === "noball") return `${ball.totalRuns}nb`;
  if (ball.extras.type === "bye") return `${ball.extras.runs}b`;
  if (ball.extras.type === "legbye") return `${ball.extras.runs}lb`;
  return String(ball.totalRuns);
}

export function formatBallBadgeTone(
  ball: Pick<BallRecord, "isWicket" | "runsOffBat" | "extras">,
  variant: "scoreboard" | "feed" = "feed",
): string {
  if (ball.isWicket) return "bg-rose-600 text-white";
  if (ball.runsOffBat === 6) return "bg-violet-500 text-white";
  if (ball.runsOffBat === 4) return "bg-emerald-500 text-pitch-950";
  if (ball.extras.type === "wide" || ball.extras.type === "noball") {
    return variant === "scoreboard"
      ? "bg-amber-500/90 text-pitch-950"
      : "bg-amber-500 text-pitch-950";
  }
  if (variant === "feed" && (ball.extras.type === "bye" || ball.extras.type === "legbye")) {
    return "bg-sky-500/80 text-white";
  }
  return "bg-white/10 text-emerald-50";
}

export function formatRunRate(runRate: number): string {
  return runRate.toFixed(2);
}

export function formatClockTime(iso: string): string {
  return new Date(iso).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function computeBackoffDelay(attempt: number, rng: () => number = Math.random): number {
  const capped = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** Math.min(attempt, 8));
  const jitter = 0.5 + rng() * 0.5;
  return Math.round(capped * jitter);
}
