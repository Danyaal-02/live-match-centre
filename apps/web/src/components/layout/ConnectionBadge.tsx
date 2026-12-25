import type { ConnectionState } from "../../types";
import { Badge } from "../ui/Badge";

const CONNECTION_META: Record<ConnectionState, { label: string; className: string }> = {
  connecting: {
    label: "Connecting",
    className: "border-amber-400/40 bg-amber-500/10 text-amber-200",
  },
  live: {
    label: "Live",
    className: "border-emerald-400/50 bg-emerald-500/15 text-emerald-200",
  },
  reconnecting: {
    label: "Reconnecting",
    className: "border-amber-400/50 bg-amber-500/15 text-amber-200",
  },
  offline: {
    label: "Offline",
    className: "border-rose-400/40 bg-rose-500/10 text-rose-200",
  },
};

export function ConnectionBadge({
  connectionState,
  onRetry,
}: {
  connectionState: ConnectionState;
  onRetry?: () => void;
}) {
  const conn = CONNECTION_META[connectionState];

  return (
    <div className="flex items-center gap-2">
      <Badge role="status" aria-live="polite" className={`gap-1.5 py-1 ${conn.className}`}>
        <span
          className={`h-2 w-2 rounded-full ${
            connectionState === "live"
              ? "animate-pulse bg-emerald-400"
              : connectionState === "offline"
                ? "bg-rose-400"
                : "bg-amber-400"
          }`}
          aria-hidden="true"
        />
        {conn.label}
      </Badge>
      {onRetry && (connectionState === "reconnecting" || connectionState === "offline") && (
        <button
          type="button"
          onClick={onRetry}
          className="rounded-full border border-white/15 bg-white/5 px-2.5 py-1 text-xs font-medium text-emerald-100 hover:bg-white/10"
        >
          Retry
        </button>
      )}
    </div>
  );
}
