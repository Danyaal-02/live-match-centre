import type { ExtrasType, WicketType } from "../models/Ball";
import type { InningsNumber, MatchStatus, ScoreSnapshot } from "../models/Match";
import type { PredictionBucket, PredictionPoints } from "../models/Prediction";
import type { UserRole } from "../models/User";

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
}

declare module "express-serve-static-core" {
  interface Request {
    authUser?: AuthUser;
  }
}

export interface SerializedMatch {
  matchId: string;
  title: string;
  teams: { a: string; b: string };
  status: MatchStatus;
  currentCycleId: number;
  lastSeq: number;
  innings: InningsNumber;
  battingTeam: string;
  bowlingTeam: string;
  target: number | null;
  score: ScoreSnapshot;
  inningsSummaries: Array<{
    cycleId: number;
    innings: InningsNumber;
    highlights: string[];
    createdAt: string;
  }>;
}

export interface SerializedBall {
  matchId: string;
  cycleId: number;
  seq: number;
  innings: InningsNumber;
  over: number;
  ballInOver: number | null;
  batter: string;
  bowler: string;
  runsOffBat: number;
  extras: {
    type: ExtrasType;
    runs: number;
  };
  totalRuns: number;
  isLegal: boolean;
  isWicket: boolean;
  wicketType: WicketType | null;
  scoreSnapshot: ScoreSnapshot;
  commentary: string | null;
  timestamp: string;
}

export interface FlatBallWsMessage extends SerializedBall {
  type: "ball";
}

export interface SerializedPrediction {
  id: string;
  matchId: string;
  cycleId: number;
  userId: string;
  innings: InningsNumber;
  over: number;
  bucket: PredictionBucket;
  status: "pending" | "scored";
  points: PredictionPoints;
}

export interface LeaderboardEntry {
  userId: string;
  name: string;
  points: number;
  exactHits: number;
}

export interface SerializedChatMessage {
  id: string;
  matchId: string;
  userId: string;
  userName: string;
  text: string;
  createdAt: string;
}

export type MatchEventType =
  | "ball"
  | "commentary"
  | "chat"
  | "innings_summary"
  | "leaderboard"
  | "cycle_reset";

export interface MatchEventEnvelope {
  type: MatchEventType;
  matchId: string;
  seq: number;
  payload: Record<string, unknown>;
  publishedAt?: number;
}

export type MatchEventListener = (envelope: MatchEventEnvelope) => void;

export interface DeliveryInput {
  runsOffBat: number;
  extras: {
    type: ExtrasType;
    runs: number;
  };
  isWicket: boolean;
  wicketType: WicketType | null;
}

export interface DeliveryCalculation {
  isLegal: boolean;
  over: number;
  ballInOver: number | null;
  totalRuns: number;
  scoreSnapshot: ScoreSnapshot;
  overCompleted: boolean;
}
