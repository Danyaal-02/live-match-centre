import { PREDICTION_BUCKETS } from "../config/constants";
import type { ExtrasType } from "../models/Ball";
import type { ScoreSnapshot } from "../models/Match";
import type { PredictionBucket, PredictionPoints } from "../models/Prediction";
import type { DeliveryCalculation, DeliveryInput } from "../types";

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
