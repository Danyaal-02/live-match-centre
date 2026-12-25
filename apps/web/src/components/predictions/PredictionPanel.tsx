"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ApiError } from "../../lib/api/client";
import { submitPrediction } from "../../lib/api/predictions.api";
import type { AuthSession, MatchRecord, PredictionBucket } from "../../types";
import { Card } from "../ui/Card";
import { Toast } from "../ui/Toast";
import { OverBucketPicker } from "./OverBucketPicker";

interface PredictionPanelProps {
  match: MatchRecord;
  session: AuthSession | null;
}

export function PredictionPanel({ match, session }: PredictionPanelProps) {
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
    <Card aria-label="Over predictions">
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

          <OverBucketPicker value={bucket} onChange={setBucket} />

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-xl bg-emerald-500 px-4 py-2.5 text-sm font-bold text-pitch-950 hover:bg-emerald-400 disabled:opacity-50"
          >
            {submitting ? "Submitting…" : `Lock Prediction (Over ${over})`}
          </button>

          {feedback && <Toast kind={feedback.kind} text={feedback.text} />}
        </form>
      )}
    </Card>
  );
}
