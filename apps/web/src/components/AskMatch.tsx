"use client";

import { useEffect, useRef, useState } from "react";
import { ApiError, askMatchQuestion } from "@/lib/api";
import type { AuthSession } from "@/lib/types";

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  0?: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  start(): void;
  stop(): void;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

declare global {
  interface Window {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  }
}

interface AskMatchProps {
  matchId: string;
  session: AuthSession | null;
}

const SAMPLE_QUESTIONS = [
  "What is the current score and overs?",
  "Who is the top batter?",
  "Who is the top bowler?",
  "Show the last 6 balls",
];

export function AskMatch({ matchId, session }: AskMatchProps) {
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  const [voiceSupported, setVoiceSupported] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);

  useEffect(() => {
    setVoiceSupported(Boolean(window.SpeechRecognition || window.webkitSpeechRecognition));
    return () => {
      recognitionRef.current?.stop();
    };
  }, []);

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

  const handleVoiceToggle = () => {
    const Ctor = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Ctor) return;

    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }

    const recognition = new Ctor();
    recognition.lang = "en-US";
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;

    recognition.onresult = (event) => {
      const transcript = event.results[0]?.[0]?.transcript?.trim() ?? "";
      if (transcript) {
        setQuestion(transcript);
        void submitQuestion(transcript);
      }
    };
    recognition.onerror = () => {
      setError("Voice input failed or microphone permission was denied.");
      setListening(false);
    };
    recognition.onend = () => {
      setListening(false);
    };

    recognitionRef.current = recognition;
    setError(null);
    setListening(true);
    recognition.start();
  };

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

      <div className="mt-2.5 flex flex-wrap gap-1.5">
        {SAMPLE_QUESTIONS.map((sample) => (
          <button
            key={sample}
            type="button"
            onClick={() => {
              setQuestion(sample);
              void submitQuestion(sample);
            }}
            className="rounded-full border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] text-emerald-100/85 hover:bg-white/10"
          >
            {sample}
          </button>
        ))}
      </div>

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
        <button
          type="button"
          disabled={!voiceSupported}
          aria-pressed={listening}
          aria-label={listening ? "Stop voice input" : "Ask with voice"}
          title={voiceSupported ? "Speak your question" : "Voice input not supported in this browser"}
          onClick={handleVoiceToggle}
          className={`rounded-xl border px-3 py-2 text-xs font-semibold transition ${
            listening
              ? "border-rose-400 bg-rose-500/20 text-rose-100"
              : "border-white/15 bg-pitch-800 text-emerald-100 hover:bg-white/10 disabled:opacity-40"
          }`}
        >
          {listening ? "Stop" : "Mic"}
        </button>
        <button
          type="submit"
          disabled={loading || !question.trim()}
          className="rounded-xl bg-emerald-500 px-4 py-2 text-xs font-bold text-pitch-950 hover:bg-emerald-400 disabled:opacity-50"
        >
          {loading ? "…" : "Ask"}
        </button>
      </form>

      {!voiceSupported && (
        <p className="mt-1.5 text-[11px] text-emerald-200/50">
          Voice input requires a browser supporting the Web Speech API.
        </p>
      )}

      {error && (
        <p
          role="alert"
          className="mt-3 rounded-lg border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200"
        >
          {error}
        </p>
      )}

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
