import { formatClockTime } from "../../lib/format";
import type { ChatMessageRecord } from "../../types";

export function ChatMessageItem({ message }: { message: ChatMessageRecord }) {
  return (
    <div className="rounded-lg bg-white/5 px-2.5 py-1.5 text-sm">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-emerald-300">{message.userName}</span>
        <span className="text-[10px] text-emerald-200/50 tabular-nums">
          {formatClockTime(message.createdAt)}
        </span>
      </div>
      <p className="mt-0.5 break-words text-emerald-50/90">{message.text}</p>
    </div>
  );
}
