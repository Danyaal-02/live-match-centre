import type { ChatMessageRecord } from "../../types";
import { requestJson } from "./client";

export async function sendChatMessage(
  matchId: string,
  token: string,
  text: string,
): Promise<ChatMessageRecord> {
  const data = await requestJson<{ message: ChatMessageRecord }>(
    `/api/matches/${encodeURIComponent(matchId)}/chat`,
    { method: "POST", token, body: { text } },
  );
  return data.message;
}
