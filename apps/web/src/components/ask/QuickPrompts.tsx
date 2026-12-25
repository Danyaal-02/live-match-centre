"use client";

const SAMPLE_QUESTIONS = [
  "What is the current score and overs?",
  "Who is the top batter?",
  "Who is the top bowler?",
  "Show the last 6 balls",
];

export function QuickPrompts({ onSelect }: { onSelect: (question: string) => void }) {
  return (
    <div className="mt-2.5 flex flex-wrap gap-1.5">
      {SAMPLE_QUESTIONS.map((sample) => (
        <button
          key={sample}
          type="button"
          onClick={() => onSelect(sample)}
          className="rounded-full border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] text-emerald-100/85 hover:bg-white/10"
        >
          {sample}
        </button>
      ))}
    </div>
  );
}
