"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { sendChatMessage } from "../../lib/api/chat.api";
import { ApiError } from "../../lib/api/client";
import type { AuthSession, ChatMessageRecord } from "../../types";
import { Card } from "../ui/Card";
import { ChatInput } from "./ChatInput";
import { ChatMessageItem } from "./ChatMessageItem";

interface ChatPanelProps {
  matchId: string;
  session: AuthSession | null;
  messages: ChatMessageRecord[];
  onSent: (message: ChatMessageRecord) => void;
}

export function ChatPanel({ matchId, session, messages, onSent }: ChatPanelProps) {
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
    <Card aria-label="Moderated fan chat" className="flex flex-col">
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
          messages.map((msg) => <ChatMessageItem key={msg.id} message={msg} />)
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
        <ChatInput
          value={text}
          sending={sending}
          error={error}
          onChange={setText}
          onSubmit={(e) => void handleSend(e)}
        />
      )}
    </Card>
  );
}
