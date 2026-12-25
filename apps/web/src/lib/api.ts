import { getApiBaseUrl } from "./config";
import type {
  AuthSession,
  BallRecord,
  ChatMessageRecord,
  InningsNumber,
  LeaderboardEntry,
  MatchRecord,
  PredictionBucket,
  PredictionRecord,
} from "./types";

export class ApiError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly retryAfterSeconds?: number;

  constructor(status: number, message: string, code = "API_ERROR", retryAfterSeconds?: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

async function requestJson<T>(
  path: string,
  options: {
    method?: "GET" | "POST";
    body?: unknown;
    token?: string | null;
  } = {},
): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }

  const response = await fetch(`${getApiBaseUrl()}${path}`, {
    method: options.method ?? "GET",
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    cache: "no-store",
  });

  let payload: Record<string, unknown> = {};
  try {
    payload = (await response.json()) as Record<string, unknown>;
  } catch {
    payload = {};
  }

  if (!response.ok) {
    const retryHeader = response.headers.get("retry-after");
    const retryNum = retryHeader ? Number(retryHeader) : undefined;
    const message =
      typeof payload.error === "string"
        ? payload.error
        : `Request failed with status ${response.status}`;
    const code = typeof payload.code === "string" ? payload.code : "API_ERROR";
    throw new ApiError(
      response.status,
      message,
      code,
      retryNum && Number.isFinite(retryNum) ? retryNum : undefined,
    );
  }

  return payload as T;
}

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

export async function signupUser(input: {
  name: string;
  email: string;
  password: string;
}): Promise<AuthSession> {
  return requestJson<AuthSession>("/api/auth/signup", { method: "POST", body: input });
}

export async function loginUser(input: {
  email: string;
  password: string;
}): Promise<AuthSession> {
  return requestJson<AuthSession>("/api/auth/login", { method: "POST", body: input });
}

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
