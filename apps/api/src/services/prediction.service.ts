import { getLogger } from "../config/logger";
import type { IMatch, InningsNumber } from "../models/Match";
import type { IPrediction, PredictionBucket, PredictionPoints } from "../models/Prediction";
import { ballRepository } from "../repositories/ball.repo";
import { matchRepository } from "../repositories/match.repo";
import { predictionRepository } from "../repositories/prediction.repo";
import type { LeaderboardEntry, MatchEventEnvelope, SerializedPrediction } from "../types";
import { runsToBucket, scorePredictionBucket } from "../utils/cricketMath";
import { AppError, isDuplicateKeyError } from "../utils/errors";
import { publishMatchEvent } from "./pubsub.service";

export type { LeaderboardEntry, SerializedPrediction };

export interface PlacePredictionInput {
  matchId: string;
  userId: string;
  innings: InningsNumber;
  over: number;
  bucket: PredictionBucket;
}

export interface ScoreOverContext {
  matchId: string;
  cycleId: number;
  innings: InningsNumber;
  over: number;
  seq: number;
}

export interface ScoreOverResult {
  scoredCount: number;
  overRuns: number;
  actualBucket: PredictionBucket;
}

export interface OverScorer {
  scoreCompletedOver(ctx: ScoreOverContext): Promise<ScoreOverResult>;
}

export interface PredictionStore {
  findMatch(matchId: string): Promise<IMatch | null>;
  hasBallForOver(
    matchId: string,
    cycleId: number,
    innings: InningsNumber,
    over: number,
  ): Promise<boolean>;
  createPrediction(
    doc: Omit<IPrediction, "userId"> & { userId: string },
  ): Promise<SerializedPrediction>;
  sumOverRuns(
    matchId: string,
    cycleId: number,
    innings: InningsNumber,
    over: number,
  ): Promise<number>;
  findPendingPredictions(
    matchId: string,
    cycleId: number,
    innings: InningsNumber,
    over: number,
  ): Promise<SerializedPrediction[]>;
  updatePredictionScore(id: string, points: PredictionPoints): Promise<void>;
  aggregateLeaderboard(matchId: string, cycleId?: number): Promise<LeaderboardEntry[]>;
}

export class MongoosePredictionStore implements PredictionStore {
  findMatch(matchId: string): Promise<IMatch | null> {
    return matchRepository.findByMatchId(matchId);
  }

  hasBallForOver(
    matchId: string,
    cycleId: number,
    innings: InningsNumber,
    over: number,
  ): Promise<boolean> {
    return ballRepository.existsForOver(matchId, cycleId, innings, over);
  }

  createPrediction(
    doc: Omit<IPrediction, "userId"> & { userId: string },
  ): Promise<SerializedPrediction> {
    return predictionRepository.create(doc);
  }

  sumOverRuns(
    matchId: string,
    cycleId: number,
    innings: InningsNumber,
    over: number,
  ): Promise<number> {
    return ballRepository.sumOverRuns(matchId, cycleId, innings, over);
  }

  findPendingPredictions(
    matchId: string,
    cycleId: number,
    innings: InningsNumber,
    over: number,
  ): Promise<SerializedPrediction[]> {
    return predictionRepository.findPending(matchId, cycleId, innings, over);
  }

  updatePredictionScore(id: string, points: PredictionPoints): Promise<void> {
    return predictionRepository.updateScore(id, points);
  }

  aggregateLeaderboard(matchId: string, cycleId?: number): Promise<LeaderboardEntry[]> {
    return predictionRepository.aggregateLeaderboard(matchId, cycleId);
  }
}

export class PredictionService implements OverScorer {
  private readonly store: PredictionStore;
  private readonly publish: (envelope: Omit<MatchEventEnvelope, "publishedAt">) => Promise<number>;

  constructor(options?: {
    store?: PredictionStore;
    publish?: (envelope: Omit<MatchEventEnvelope, "publishedAt">) => Promise<number>;
  }) {
    this.store = options?.store ?? new MongoosePredictionStore();
    this.publish = options?.publish ?? publishMatchEvent;
  }

  async placePrediction(input: PlacePredictionInput): Promise<SerializedPrediction> {
    const match = await this.store.findMatch(input.matchId);
    if (!match) {
      throw new AppError(404, `Match '${input.matchId}' not found`, "MATCH_NOT_FOUND");
    }

    const cycleId = match.currentCycleId;

    if (input.innings < match.innings) {
      throw new AppError(409, "Cannot predict a completed innings", "OVER_LOCKED");
    }

    if (input.innings === match.innings) {
      const currentOver = Math.floor(match.score.legalBalls / 6) + 1;
      if (input.over < currentOver) {
        throw new AppError(409, "Over is already completed", "OVER_LOCKED");
      }
      if (input.over === currentOver && match.score.legalBalls % 6 > 0) {
        throw new AppError(409, "Over is already in progress", "OVER_LOCKED");
      }
    }

    const ballExists = await this.store.hasBallForOver(
      input.matchId,
      cycleId,
      input.innings,
      input.over,
    );
    if (ballExists) {
      throw new AppError(409, "Over is locked because a ball has already been bowled", "OVER_LOCKED");
    }

    try {
      return await this.store.createPrediction({
        matchId: input.matchId,
        cycleId,
        userId: input.userId,
        innings: input.innings,
        over: input.over,
        bucket: input.bucket,
        status: "pending",
        points: 0,
      });
    } catch (err) {
      if (isDuplicateKeyError(err)) {
        throw new AppError(
          409,
          "You have already submitted a prediction for this over",
          "PREDICTION_DUPLICATE",
        );
      }
      throw err;
    }
  }

  async scoreCompletedOver(ctx: ScoreOverContext): Promise<ScoreOverResult> {
    const overRuns = await this.store.sumOverRuns(ctx.matchId, ctx.cycleId, ctx.innings, ctx.over);
    const actualBucket = runsToBucket(overRuns);
    const pending = await this.store.findPendingPredictions(
      ctx.matchId,
      ctx.cycleId,
      ctx.innings,
      ctx.over,
    );

    if (pending.length === 0) {
      return { scoredCount: 0, overRuns, actualBucket };
    }

    for (const prediction of pending) {
      const points = scorePredictionBucket(prediction.bucket, actualBucket);
      await this.store.updatePredictionScore(prediction.id, points);
    }

    const leaderboard = await this.store.aggregateLeaderboard(ctx.matchId);
    await this.publish({
      type: "leaderboard",
      matchId: ctx.matchId,
      seq: ctx.seq,
      payload: {
        cycleId: ctx.cycleId,
        innings: ctx.innings,
        over: ctx.over,
        overRuns,
        actualBucket,
        scoredCount: pending.length,
        leaderboard,
      },
    });

    getLogger().info(
      {
        matchId: ctx.matchId,
        cycleId: ctx.cycleId,
        innings: ctx.innings,
        over: ctx.over,
        overRuns,
        actualBucket,
        scoredCount: pending.length,
      },
      "Scored completed over predictions",
    );

    return {
      scoredCount: pending.length,
      overRuns,
      actualBucket,
    };
  }

  async getLeaderboard(
    matchId: string,
    cycle: "all" | "current" = "all",
  ): Promise<LeaderboardEntry[]> {
    const match = await this.store.findMatch(matchId);
    if (!match) {
      throw new AppError(404, `Match '${matchId}' not found`, "MATCH_NOT_FOUND");
    }

    const filterCycleId = cycle === "current" ? match.currentCycleId : undefined;
    return this.store.aggregateLeaderboard(matchId, filterCycleId);
  }
}
