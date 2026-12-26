"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation } from "@tanstack/react-query";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { useAuthContext } from "../../context/AuthContext";
import { ApiError } from "../../lib/api/client";
import { submitPrediction } from "../../lib/api/predictions.api";
import { predictionFormSchema, type PredictionFormValues } from "../../lib/schemas";
import type { MatchRecord } from "../../types";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";
import { Toast } from "../ui/Toast";
import { OverBucketPicker } from "./OverBucketPicker";

interface PredictionPanelProps {
  match: MatchRecord;
}

export function PredictionPanel({ match }: PredictionPanelProps) {
  const { session } = useAuthContext();
  const nextOpenOver = Math.floor(match.score.legalBalls / 6) + 2;
  const [feedback, setFeedback] = useState<{ kind: "success" | "error"; text: string } | null>(
    null,
  );

  const form = useForm<PredictionFormValues>({
    resolver: zodResolver(predictionFormSchema),
    defaultValues: { over: nextOpenOver, bucket: "6-10" },
  });

  const watchedOver = form.watch("over");
  const watchedBucket = form.watch("bucket");

  useEffect(() => {
    const current = Number(form.getValues("over")) || 1;
    if (current < nextOpenOver) {
      form.setValue("over", nextOpenOver);
    }
  }, [form, nextOpenOver]);

  const mutation = useMutation({
    mutationFn: async (values: PredictionFormValues) => {
      if (!session) {
        throw new Error("Sign in required");
      }
      return submitPrediction(match.matchId, session.token, {
        innings: match.innings,
        over: values.over,
        bucket: values.bucket,
      });
    },
    onMutate: () => setFeedback(null),
    onSuccess: (pred) => {
      setFeedback({
        kind: "success",
        text: `Locked in "${pred.bucket}" for Innings ${pred.innings}, Over ${pred.over} (Cycle ${pred.cycleId}).`,
      });
    },
    onError: (err) => {
      if (err instanceof ApiError) {
        setFeedback({ kind: "error", text: err.message });
      } else {
        setFeedback({ kind: "error", text: "Unable to submit prediction. Please retry." });
      }
    },
  });

  const validationError =
    form.formState.errors.over?.message ?? form.formState.errors.bucket?.message ?? null;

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
        <form
          onSubmit={form.handleSubmit((values) => mutation.mutate(values))}
          noValidate
          className="mt-4 space-y-3"
        >
          <div>
            <label htmlFor="prediction-over" className="block text-xs font-medium text-emerald-200">
              Over number (Innings {match.innings}, Cycle {match.currentCycleId})
            </label>
            <input
              id="prediction-over"
              type="number"
              min={1}
              aria-invalid={Boolean(form.formState.errors.over)}
              {...form.register("over", { valueAsNumber: true })}
              className="mt-1 w-full rounded-xl border border-white/15 bg-pitch-800 px-3 py-2 text-sm text-white tabular-nums"
            />
          </div>

          <OverBucketPicker
            value={watchedBucket}
            onChange={(nextBucket) => form.setValue("bucket", nextBucket, { shouldValidate: true })}
          />

          <Button
            type="submit"
            disabled={mutation.isPending}
            className="w-full py-2.5 text-sm font-bold"
          >
            {mutation.isPending ? "Submitting…" : `Lock Prediction (Over ${watchedOver || 1})`}
          </Button>

          {validationError && <Toast kind="error" text={validationError} />}
          {!validationError && feedback && <Toast kind={feedback.kind} text={feedback.text} />}
        </form>
      )}
    </Card>
  );
}
