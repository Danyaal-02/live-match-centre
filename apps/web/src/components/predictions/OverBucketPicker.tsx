"use client";

import type { PredictionBucket } from "../../types";

const BUCKETS: ReadonlyArray<{ value: PredictionBucket; label: string; hint: string }> = [
  { value: "0-5", label: "0–5 runs", hint: "Tight over" },
  { value: "6-10", label: "6–10 runs", hint: "Steady rate" },
  { value: "11+", label: "11+ runs", hint: "Big over" },
];

export function OverBucketPicker({
  value,
  onChange,
}: {
  value: PredictionBucket;
  onChange: (bucket: PredictionBucket) => void;
}) {
  return (
    <fieldset>
      <legend className="text-xs font-medium text-emerald-200">Runs bucket</legend>
      <div className="mt-1.5 grid grid-cols-3 gap-2">
        {BUCKETS.map((option) => {
          const selected = value === option.value;
          return (
            <button
              key={option.value}
              type="button"
              aria-pressed={selected}
              onClick={() => onChange(option.value)}
              className={`rounded-xl border px-2 py-2.5 text-center transition ${
                selected
                  ? "border-emerald-400 bg-emerald-500/20 text-white"
                  : "border-white/10 bg-pitch-800/60 text-emerald-100/80 hover:border-white/25"
              }`}
            >
              <span className="block text-xs font-bold">{option.label}</span>
              <span className="block text-[10px] text-emerald-200/70">{option.hint}</span>
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}
