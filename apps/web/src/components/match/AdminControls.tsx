"use client";

import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { useAuthContext } from "../../context/AuthContext";
import { ApiError } from "../../lib/api/client";
import { simulateMatchAction } from "../../lib/api/matches.api";
import { Button } from "../ui/Button";

type SimAction = "next" | "start" | "stop";

export function AdminControls({ matchId }: { matchId: string }) {
  const { session } = useAuthContext();
  const [message, setMessage] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: async (action: SimAction) => {
      if (!session) {
        throw new Error("Admin session required");
      }
      await simulateMatchAction(matchId, session.token, action);
      return action;
    },
    onMutate: () => setMessage(null),
    onSuccess: (action) => {
      setMessage(
        action === "next"
          ? "Advanced 1 ball."
          : action === "start"
            ? "Simulator resumed cluster-wide."
            : "Simulator paused cluster-wide.",
      );
    },
    onError: (err) => {
      setMessage(err instanceof ApiError ? err.message : "Action failed");
    },
  });

  if (!session) {
    return null;
  }

  return (
    <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-white/10 pt-3">
      <span className="text-[11px] font-semibold uppercase tracking-wider text-amber-300">
        Admin
      </span>
      <Button
        disabled={mutation.isPending}
        onClick={() => mutation.mutate("next")}
        className="rounded-lg px-3 py-1.5"
      >
        Next Ball
      </Button>
      <Button
        variant="secondary"
        disabled={mutation.isPending}
        onClick={() => mutation.mutate("start")}
        className="rounded-lg border-emerald-400/30 bg-emerald-500/10 px-3 py-1.5 text-emerald-200 hover:bg-emerald-500/20"
      >
        Resume Auto
      </Button>
      <Button
        variant="danger"
        disabled={mutation.isPending}
        onClick={() => mutation.mutate("stop")}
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
