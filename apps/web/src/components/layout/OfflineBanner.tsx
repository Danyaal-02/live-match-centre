export function OfflineBanner({ savedAt }: { savedAt: string | null }) {
  return (
    <div
      role="alert"
      className="mt-3 rounded-xl border border-amber-400/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-100"
    >
      Offline mode — showing cached scorecard
      {savedAt ? ` saved ${new Date(savedAt).toLocaleTimeString()}` : ""}.
    </div>
  );
}
