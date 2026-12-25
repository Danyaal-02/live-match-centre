"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ApiError, submitPrediction } from "@/lib/api";
import type { AuthSession, MatchRecord, PredictionBucket } from "@/lib/types";

interface PredictionsProps {
  match: MatchRecord;
  session: AuthSession | null;
}

const BUCKETS: ReadonlyArray<{ value: PredictionBucket; label: string; hint: string }> = [
  { value: "0-5", label: "0–5 runs", hint: "Tight over" },
  { value: "6-10", label: "6–10 runs", hint: "Steady rate" },
  { value: "11+", label: "11+ runs", hint: "Big over" },
];

export function Predictions({ match, session }: PredictionsProps) {
  const nextOpenOver = Math.floor(match.score.legalBalls / 6) + 2;
  const [over, setOver] = useState<number>(nextOpenOver);
  const [bucket, setBucket] = useState<PredictionBucket>("6-10");
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: "success" | "error"; text: string } | null>(
    null,
  );

  useEffect(() => {
    setOver((prev) => (prev < nextOpenOver ? nextOpenOver : prev));
  }, [nextOpenOver]);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!session) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      const pred = await submitPrediction(match.matchId, session.token, {
        innings: match.innings,
        over,
        bucket,
      });
      setFeedback({
        kind: "success",
        text: `Locked in "${pred.bucket}" for Innings ${pred.innings}, Over ${pred.over} (Cycle ${pred.cycleId}).`,
      });
    } catch (err) {
      if (err instanceof ApiError) {
        setFeedback({ kind: "error", text: err.message });
      } else {
        setFeedback({ kind: "error", text: "Unable to submit prediction. Please retry." });
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section
      aria-label="Over predictions"
      className="rounded-2xl border border-white/10 bg-pitch-900/80 p-4"
    >
      <h2 className="text-sm font-bold uppercase tracking-wider text-emerald-200">
        Predict the Over
      </h2>
      <p className="mt-1 text-xs text-emerald-200/70">
        Exact bucket: <strong className="text-emerald-300">10 pts</strong> &middot; Adjacent:{" "}
        <strong className="text-emerald-300">3 pts</strong>
      </p>

      {!session ? (
        <div className="mt-4 rounded-xl border border-white/10 bg-pitch-800/50 p-4 text-center">
          <p className="text-sm text-emerald-100/80">Sign in to lock your over predictions.</p>
          <Link
            href="/login"
            className="mt-3 inline-flex rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-pitch-950 hover:bg-emerald-400"
          >
            Sign in / Sign up
          </Link>
        </div>
      ) : (
        <form onSubmit={(e) => void handleSubmit(e)} className="mt-4 space-y-3">
          <div>
            <label htmlFor="prediction-over" className="block text-xs font-medium text-emerald-200">
              Over number (Innings {match.innings}, Cycle {match.currentCycleId})
            </label>
            <input
              id="prediction-over"
              type="number"
              min={1}
              value={over}
              onChange={(e) => setOver(Math.max(1, Number(e.target.value) || 1))}
              className="mt-1 w-full rounded-xl border border-white/15 bg-pitch-800 px-3 py-2 text-sm text-white tabular-nums"
              required
            />
          </div>

          <fieldset>
            <legend className="text-xs font-medium text-emerald-200">Runs bucket</legend>
            <div className="mt-1.5 grid grid-cols-3 gap-2">
              {BUCKETS.map((option) => {
                const selected = bucket === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setBucket(option.value)}
                    className={`rounded-xl border px-2 py-2.5 text-center transition ${
                      selected
                        ? "border-emerald-400 bg-emerald-500/20 text-white"
                        : "border-white/10 bg-pitch-800/60 text-emerald-100/80 hover:border-white/25"
                    }`}
                  >
                    <span className="block text-xs font-bold">{option.label}</span>
                    <span className="block text-[10px] text-emerald-200/70">{option.hint}</span>
                  </button>
                );
              })}
            </div>
          </fieldset>

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-xl bg-emerald-500 px-4 py-2.5 text-sm font-bold text-pitch-950 hover:bg-emerald-400 disabled:opacity-50"
          >
            {submitting ? "Submitting…" : `Lock Prediction (Over ${over})`}
          </button>

          {feedback && (
            <p
              role={feedback.kind === "error" ? "alert" : "status"}
              className={`rounded-lg border px-3 py-2 text-xs ${
                feedback.kind === "success"
                  ? "border-emerald-400/30 bg-emerald-500/10 text-emerald-200"
                  : "border-rose-400/30 bg-rose-500/10 text-rose-200"
              }`}
            >
              {feedback.text}
            </p>
          )}
        </form>
      )}
    </section>
  );
}
