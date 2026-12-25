import type { ExtrasType, IBall, WicketType } from "../models/Ball";
import type { IMatch, InningsNumber, MatchStatus, ScoreSnapshot } from "../models/Match";
import type { PredictionBucket, PredictionPoints } from "../models/Prediction";

export const PREDICTION_BUCKETS: readonly PredictionBucket[] = ["0-5", "6-10", "11+"];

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

export function isLegalDelivery(extrasType: ExtrasType): boolean {
  return extrasType !== "wide" && extrasType !== "noball";
}

export function formatOversDisplay(legalBalls: number): string {
  const safeBalls = Math.max(0, Math.floor(legalBalls));
  return `${Math.floor(safeBalls / 6)}.${safeBalls % 6}`;
}

export function calculateRunRate(runs: number, legalBalls: number): number {
  if (legalBalls <= 0) {
    return 0;
  }
  return Number(((runs / legalBalls) * 6).toFixed(2));
}

export function computeScoreSnapshot(
  runs: number,
  wickets: number,
  legalBalls: number,
): ScoreSnapshot {
  return {
    runs,
    wickets,
    legalBalls,
    oversDisplay: formatOversDisplay(legalBalls),
    runRate: calculateRunRate(runs, legalBalls),
  };
}

export function computeOverAndBallInOver(
  prevLegalBalls: number,
  isLegal: boolean,
): { over: number; ballInOver: number | null } {
  const safePrev = Math.max(0, Math.floor(prevLegalBalls));
  const over = Math.floor(safePrev / 6) + 1;
  const ballInOver = isLegal ? (safePrev % 6) + 1 : null;
  return { over, ballInOver };
}

export function calculateTotalRuns(runsOffBat: number, extrasRuns: number): number {
  return Math.max(0, runsOffBat) + Math.max(0, extrasRuns);
}

export function computeDeliveryOutcome(
  prevScore: ScoreSnapshot,
  delivery: DeliveryInput,
): DeliveryCalculation {
  const isLegal = isLegalDelivery(delivery.extras.type);
  const { over, ballInOver } = computeOverAndBallInOver(prevScore.legalBalls, isLegal);
  const totalRuns = calculateTotalRuns(delivery.runsOffBat, delivery.extras.runs);
  const nextRuns = prevScore.runs + totalRuns;
  const nextWickets = delivery.isWicket ? Math.min(10, prevScore.wickets + 1) : prevScore.wickets;
  const nextLegalBalls = prevScore.legalBalls + (isLegal ? 1 : 0);
  const scoreSnapshot = computeScoreSnapshot(nextRuns, nextWickets, nextLegalBalls);
  const overCompleted = isLegal && ballInOver === 6;

  return {
    isLegal,
    over,
    ballInOver,
    totalRuns,
    scoreSnapshot,
    overCompleted,
  };
}

export function createEmptyScore(): ScoreSnapshot {
  return {
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    oversDisplay: "0.0",
    runRate: 0,
  };
}

export function serializeMatch(match: IMatch): SerializedMatch {
  return {
    matchId: match.matchId,
    title: match.title,
    teams: { a: match.teams.a, b: match.teams.b },
    status: match.status,
    currentCycleId: match.currentCycleId,
    lastSeq: match.lastSeq,
    innings: match.innings,
    battingTeam: match.battingTeam,
    bowlingTeam: match.bowlingTeam,
    target: match.target,
    score: {
      runs: match.score.runs,
      wickets: match.score.wickets,
      legalBalls: match.score.legalBalls,
      oversDisplay: match.score.oversDisplay,
      runRate: match.score.runRate,
    },
    inningsSummaries: (match.inningsSummaries ?? []).map((summary) => ({
      cycleId: summary.cycleId,
      innings: summary.innings,
      highlights: [...summary.highlights],
      createdAt:
        summary.createdAt instanceof Date
          ? summary.createdAt.toISOString()
          : String(summary.createdAt),
    })),
  };
}

export function serializeBall(ball: IBall): SerializedBall {
  return {
    matchId: ball.matchId,
    cycleId: ball.cycleId,
    seq: ball.seq,
    innings: ball.innings,
    over: ball.over,
    ballInOver: ball.ballInOver,
    batter: ball.batter,
    bowler: ball.bowler,
    runsOffBat: ball.runsOffBat,
    extras: {
      type: ball.extras.type,
      runs: ball.extras.runs,
    },
    totalRuns: ball.totalRuns,
    isLegal: ball.isLegal,
    isWicket: ball.isWicket,
    wicketType: ball.wicketType,
    scoreSnapshot: {
      runs: ball.scoreSnapshot.runs,
      wickets: ball.scoreSnapshot.wickets,
      legalBalls: ball.scoreSnapshot.legalBalls,
      oversDisplay: ball.scoreSnapshot.oversDisplay,
      runRate: ball.scoreSnapshot.runRate,
    },
    commentary: ball.commentary ?? null,
    timestamp:
      ball.timestamp instanceof Date ? ball.timestamp.toISOString() : String(ball.timestamp),
  };
}

export function flattenBallEvent(
  matchId: string,
  seq: number,
  payload: Record<string, unknown>,
): FlatBallWsMessage {
  const {
    type: _ignoredType,
    seq: _ignoredSeq,
    matchId: _ignoredMatchId,
    ...rest
  } = payload;
  return {
    ...(rest as Omit<SerializedBall, "matchId" | "seq">),
    type: "ball",
    seq,
    matchId,
  };
}

export function runsToBucket(runs: number): PredictionBucket {
  if (runs <= 5) {
    return "0-5";
  }
  if (runs <= 10) {
    return "6-10";
  }
  return "11+";
}

export function scorePredictionBucket(
  predicted: PredictionBucket,
  actual: PredictionBucket,
): PredictionPoints {
  if (predicted === actual) {
    return 10;
  }
  const predictedIdx = PREDICTION_BUCKETS.indexOf(predicted);
  const actualIdx = PREDICTION_BUCKETS.indexOf(actual);
  if (predictedIdx >= 0 && actualIdx >= 0 && Math.abs(predictedIdx - actualIdx) === 1) {
    return 3;
  }
  return 0;
}
