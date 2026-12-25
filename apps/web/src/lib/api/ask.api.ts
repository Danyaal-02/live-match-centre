import { requestJson } from "./client";

export async function askMatchQuestion(
  matchId: string,
  question: string,
  token?: string | null,
): Promise<string> {
  const data = await requestJson<{ answer: string }>(
    `/api/matches/${encodeURIComponent(matchId)}/ask`,
    { method: "POST", token, body: { question } },
  );
  return data.answer;
}
