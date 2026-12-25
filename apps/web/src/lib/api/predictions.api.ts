import type {
  InningsNumber,
  LeaderboardEntry,
  PredictionBucket,
  PredictionRecord,
} from "../../types";
import { requestJson } from "./client";

export async function submitPrediction(
  matchId: string,
  token: string,
  input: { innings: InningsNumber; over: number; bucket: PredictionBucket },
): Promise<PredictionRecord> {
  const data = await requestJson<{ prediction: PredictionRecord }>(
    `/api/matches/${encodeURIComponent(matchId)}/predictions`,
    { method: "POST", token, body: input },
  );
  return data.prediction;
}

export async function fetchLeaderboard(
  matchId: string,
  cycle: "all" | "current" = "all",
): Promise<LeaderboardEntry[]> {
  const suffix = cycle === "current" ? "?cycle=current" : "";
  const data = await requestJson<{ leaderboard: LeaderboardEntry[] }>(
    `/api/matches/${encodeURIComponent(matchId)}/leaderboard${suffix}`,
  );
  return data.leaderboard;
}
