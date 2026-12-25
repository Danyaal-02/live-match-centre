import type { BallRecord, MatchRecord } from "../../types";
import { requestJson } from "./client";

export async function fetchMatches(): Promise<MatchRecord[]> {
  const data = await requestJson<{ matches: MatchRecord[] }>("/api/matches");
  return data.matches;
}

export async function fetchBallsSince(matchId: string, since = 0): Promise<BallRecord[]> {
  const data = await requestJson<{ balls: BallRecord[] }>(
    `/api/matches/${encodeURIComponent(matchId)}/balls?since=${encodeURIComponent(String(since))}`,
  );
  return data.balls;
}

export async function simulateMatchAction(
  matchId: string,
  token: string,
  action: "next" | "start" | "stop",
): Promise<Record<string, unknown>> {
  return requestJson<Record<string, unknown>>(
    `/api/matches/${encodeURIComponent(matchId)}/simulate`,
    { method: "POST", token, body: { action } },
  );
}
