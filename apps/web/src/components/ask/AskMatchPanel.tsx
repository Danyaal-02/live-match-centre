"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { useAuthContext } from "../../context/AuthContext";
import { useSpeechInput } from "../../hooks/useSpeechInput";
import { askMatchQuestion } from "../../lib/api/ask.api";
import { ApiError } from "../../lib/api/client";
import { askFormSchema, type AskFormValues } from "../../lib/schemas";
import { Button } from "../ui/Button";
import { Toast } from "../ui/Toast";
import { QuickPrompts } from "./QuickPrompts";
import { VoiceInputButton } from "./VoiceInputButton";

interface AskMatchPanelProps {
  matchId: string;
}

export function AskMatchPanel({ matchId }: AskMatchPanelProps) {
  const { session } = useAuthContext();
  const [answer, setAnswer] = useState<string | null>(null);
  const [apiError, setApiError] = useState<string | null>(null);

  const form = useForm<AskFormValues>({
    resolver: zodResolver(askFormSchema),
    defaultValues: { question: "" },
  });

  const questionValue = form.watch("question");

  const mutation = useMutation({
    mutationFn: async (trimmed: string) => askMatchQuestion(matchId, trimmed, session?.token),
    onMutate: () => {
      setApiError(null);
      setAnswer(null);
    },
    onSuccess: (response) => {
      setAnswer(response);
    },
    onError: (err) => {
      setApiError(err instanceof ApiError ? err.message : "Could not reach match analyst.");
    },
  });

  const speech = useSpeechInput((transcript) => {
    form.setValue("question", transcript, { shouldValidate: true });
    const parsed = askFormSchema.safeParse({ question: transcript });
    if (parsed.success) {
      mutation.mutate(parsed.data.question);
    }
  });

  const validationError = form.formState.errors.question?.message ?? null;
  const displayError = apiError ?? validationError ?? speech.speechError;

  return (
    <section
      aria-label="Ask the match AI"
      className="rounded-2xl border border-emerald-400/20 bg-pitch-900/85 p-4"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-bold uppercase tracking-wider text-emerald-200">
          Ask the Match
        </h2>
        <span className="text-[11px] text-emerald-300/70">Grounded stats only</span>
      </div>

      <QuickPrompts
        onSelect={(sample) => {
          form.setValue("question", sample, { shouldValidate: true });
          mutation.mutate(sample);
        }}
      />

      <form
        onSubmit={form.handleSubmit((values) => mutation.mutate(values.question))}
        noValidate
        className="mt-3 flex gap-2"
      >
        <label htmlFor="ask-input" className="sr-only">
          Ask a question about this match
        </label>
        <input
          id="ask-input"
          type="text"
          maxLength={500}
          aria-invalid={Boolean(form.formState.errors.question)}
          {...form.register("question")}
          placeholder="Ask about scores, batters, wickets…"
          className="min-w-0 flex-1 rounded-xl border border-white/15 bg-pitch-800 px-3 py-2 text-sm text-white placeholder:text-emerald-200/40"
        />
        <VoiceInputButton
          supported={speech.supported}
          listening={speech.listening}
          onToggle={speech.toggle}
        />
        <Button type="submit" disabled={mutation.isPending || !questionValue.trim()} className="font-bold">
          {mutation.isPending ? "…" : "Ask"}
        </Button>
      </form>

      {!speech.supported && (
        <p className="mt-1.5 text-[11px] text-emerald-200/50">
          Voice input requires a browser supporting the Web Speech API.
        </p>
      )}

      {displayError && <Toast kind="error" text={displayError} className="mt-3" />}

      {answer && (
        <div
          aria-live="polite"
          className="mt-3 rounded-xl border border-emerald-400/25 bg-pitch-800/70 p-3 text-sm leading-relaxed text-emerald-50"
        >
          {answer}
        </div>
      )}
    </section>
  );
}
