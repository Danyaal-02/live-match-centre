export function CycleBanner({ title, cycleId }: { title: string; cycleId: number }) {
  return (
    <p className="text-xs font-semibold uppercase tracking-widest text-emerald-300/80">
      {title} &middot; Cycle {cycleId}
    </p>
  );
}
