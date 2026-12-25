"use client";

import { Button } from "../ui/Button";
import { Toast } from "../ui/Toast";

export function ChatInput({
  value,
  sending,
  error,
  onChange,
  onSubmit,
}: {
  value: string;
  sending: boolean;
  error: string | null;
  onChange: (value: string) => void;
  onSubmit: (event: React.FormEvent) => void;
}) {
  return (
    <form onSubmit={onSubmit} className="space-y-2">
      <div className="flex gap-2">
        <label htmlFor="chat-input" className="sr-only">
          Chat message
        </label>
        <input
          id="chat-input"
          type="text"
          maxLength={500}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="Share your take…"
          className="min-w-0 flex-1 rounded-xl border border-white/15 bg-pitch-800 px-3 py-2 text-sm text-white placeholder:text-emerald-200/40"
        />
        <Button type="submit" disabled={sending || !value.trim()} className="font-bold">
          {sending ? "…" : "Send"}
        </Button>
      </div>
      {error && <Toast kind="error" text={error} className="py-1.5" />}
    </form>
  );
}
