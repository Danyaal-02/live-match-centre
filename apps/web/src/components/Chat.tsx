"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ApiError, sendChatMessage } from "@/lib/api";
import type { AuthSession, ChatMessageRecord } from "@/lib/types";

interface ChatProps {
  matchId: string;
  session: AuthSession | null;
  messages: ChatMessageRecord[];
  onSent: (message: ChatMessageRecord) => void;
}

export function Chat({ matchId, session, messages, onSent }: ChatProps) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const listEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    listEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages.length]);

  const handleSend = async (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = text.trim();
    if (!session || !trimmed) return;

    setSending(true);
    setError(null);
    try {
      const saved = await sendChatMessage(matchId, session.token, trimmed);
      onSent(saved);
      setText("");
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 429 && err.retryAfterSeconds) {
          setError(`Rate limited — try again in ${err.retryAfterSeconds}s.`);
        } else {
          setError(err.message);
        }
      } else {
        setError("Failed to send message.");
      }
    } finally {
      setSending(false);
    }
  };

  return (
    <section
      aria-label="Moderated fan chat"
      className="flex flex-col rounded-2xl border border-white/10 bg-pitch-900/80 p-4"
    >
      <div className="mb-2 flex items-center justify-between">
        <h2 className="text-sm font-bold uppercase tracking-wider text-emerald-200">Fan Chat</h2>
        <span className="text-[11px] text-emerald-200/60">5 msgs / 10s &middot; Moderated</span>
      </div>

      <div
        role="log"
        aria-live="polite"
        className="mb-3 max-h-64 min-h-[160px] space-y-2 overflow-y-auto rounded-xl border border-white/5 bg-pitch-950/60 p-3"
      >
        {messages.length === 0 ? (
          <p className="py-6 text-center text-xs text-emerald-200/50">
            No messages yet. Start the banter!
          </p>
        ) : (
          messages.map((msg) => (
            <div key={msg.id} className="rounded-lg bg-white/5 px-2.5 py-1.5 text-sm">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-emerald-300">{msg.userName}</span>
                <span className="text-[10px] text-emerald-200/50 tabular-nums">
                  {new Date(msg.createdAt).toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </span>
              </div>
              <p className="mt-0.5 break-words text-emerald-50/90">{msg.text}</p>
            </div>
          ))
        )}
        <div ref={listEndRef} />
      </div>

      {!session ? (
        <Link
          href="/login"
          className="rounded-xl border border-emerald-400/30 bg-emerald-500/10 py-2 text-center text-xs font-semibold text-emerald-200 hover:bg-emerald-500/20"
        >
          Sign in to join chat
        </Link>
      ) : (
        <form onSubmit={(e) => void handleSend(e)} className="space-y-2">
          <div className="flex gap-2">
            <label htmlFor="chat-input" className="sr-only">
              Chat message
            </label>
            <input
              id="chat-input"
              type="text"
              maxLength={500}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Share your take…"
              className="min-w-0 flex-1 rounded-xl border border-white/15 bg-pitch-800 px-3 py-2 text-sm text-white placeholder:text-emerald-200/40"
            />
            <button
              type="submit"
              disabled={sending || !text.trim()}
              className="rounded-xl bg-emerald-500 px-4 py-2 text-xs font-bold text-pitch-950 hover:bg-emerald-400 disabled:opacity-50"
            >
              {sending ? "…" : "Send"}
            </button>
          </div>
          {error && (
            <p
              role="alert"
              className="rounded-lg border border-rose-400/30 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-200"
            >
              {error}
            </p>
          )}
        </form>
      )}
    </section>
  );
}
