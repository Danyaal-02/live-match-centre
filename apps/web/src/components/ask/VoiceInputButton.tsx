"use client";

export function VoiceInputButton({
  supported,
  listening,
  onToggle,
}: {
  supported: boolean;
  listening: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      disabled={!supported}
      aria-pressed={listening}
      aria-label={listening ? "Stop voice input" : "Ask with voice"}
      title={supported ? "Speak your question" : "Voice input not supported in this browser"}
      onClick={onToggle}
      className={`rounded-xl border px-3 py-2 text-xs font-semibold transition ${
        listening
          ? "border-rose-400 bg-rose-500/20 text-rose-100"
          : "border-white/15 bg-pitch-800 text-emerald-100 hover:bg-white/10 disabled:opacity-40"
      }`}
    >
      {listening ? "Stop" : "Mic"}
    </button>
  );
}
