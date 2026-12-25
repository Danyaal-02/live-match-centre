"use client";

import { useState } from "react";
import { ApiError } from "../../lib/api/client";
import { simulateMatchAction } from "../../lib/api/matches.api";
import type { AuthSession } from "../../types";
import { Button } from "../ui/Button";

export function AdminControls({ matchId, session }: { matchId: string; session: AuthSession }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const handleSimulate = async (action: "next" | "start" | "stop") => {
    setBusy(true);
    setMessage(null);
    try {
      await simulateMatchAction(matchId, session.token, action);
      setMessage(
        action === "next"
          ? "Advanced 1 ball."
          : action === "start"
            ? "Simulator resumed cluster-wide."
            : "Simulator paused cluster-wide.",
      );
    } catch (err) {
      setMessage(err instanceof ApiError ? err.message : "Action failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-white/10 pt-3">
      <span className="text-[11px] font-semibold uppercase tracking-wider text-amber-300">
        Admin
      </span>
      <Button
        disabled={busy}
        onClick={() => void handleSimulate("next")}
        className="rounded-lg px-3 py-1.5"
      >
        Next Ball
      </Button>
      <Button
        variant="secondary"
        disabled={busy}
        onClick={() => void handleSimulate("start")}
        className="rounded-lg border-emerald-400/30 bg-emerald-500/10 px-3 py-1.5 text-emerald-200 hover:bg-emerald-500/20"
      >
        Resume Auto
      </Button>
      <Button
        variant="danger"
        disabled={busy}
        onClick={() => void handleSimulate("stop")}
        className="rounded-lg px-3 py-1.5"
      >
        Pause Auto
      </Button>
      {message && (
        <span className="text-xs text-emerald-200/80" role="status">
          {message}
        </span>
      )}
    </div>
  );
}
