"use client";

import { useState } from "react";
import { useSpeechInput } from "../../hooks/useSpeechInput";
import { askMatchQuestion } from "../../lib/api/ask.api";
import { ApiError } from "../../lib/api/client";
import type { AuthSession } from "../../types";
import { Toast } from "../ui/Toast";
import { QuickPrompts } from "./QuickPrompts";
import { VoiceInputButton } from "./VoiceInputButton";

interface AskMatchPanelProps {
  matchId: string;
  session: AuthSession | null;
}

export function AskMatchPanel({ matchId, session }: AskMatchPanelProps) {
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submitQuestion = async (q: string) => {
    const trimmed = q.trim();
    if (!trimmed) return;
    setLoading(true);
    setError(null);
    setAnswer(null);
    try {
      const response = await askMatchQuestion(matchId, trimmed, session?.token);
      setAnswer(response);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not reach match analyst.");
    } finally {
      setLoading(false);
    }
  };

  const speech = useSpeechInput((transcript) => {
    setQuestion(transcript);
    void submitQuestion(transcript);
  });

  const displayError = error ?? speech.speechError;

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
          setQuestion(sample);
          void submitQuestion(sample);
        }}
      />

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submitQuestion(question);
        }}
        className="mt-3 flex gap-2"
      >
        <label htmlFor="ask-input" className="sr-only">
          Ask a question about this match
        </label>
        <input
          id="ask-input"
          type="text"
          maxLength={500}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Ask about scores, batters, wickets…"
          className="min-w-0 flex-1 rounded-xl border border-white/15 bg-pitch-800 px-3 py-2 text-sm text-white placeholder:text-emerald-200/40"
        />
        <VoiceInputButton
          supported={speech.supported}
          listening={speech.listening}
          onToggle={speech.toggle}
        />
        <button
          type="submit"
          disabled={loading || !question.trim()}
          className="rounded-xl bg-emerald-500 px-4 py-2 text-xs font-bold text-pitch-950 hover:bg-emerald-400 disabled:opacity-50"
        >
          {loading ? "…" : "Ask"}
        </button>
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
