export function Toast({
  kind,
  text,
  className = "",
}: {
  kind: "success" | "error" | "warning";
  text: string;
  className?: string;
}) {
  const classes =
    kind === "success"
      ? "border-emerald-400/30 bg-emerald-500/10 text-emerald-200"
      : kind === "warning"
        ? "border-amber-400/30 bg-amber-500/10 text-amber-100"
        : "border-rose-400/30 bg-rose-500/10 text-rose-200";

  return (
    <p
      role={kind === "success" ? "status" : "alert"}
      className={`rounded-lg border px-3 py-2 text-xs ${classes} ${className}`}
    >
      {text}
    </p>
  );
}
