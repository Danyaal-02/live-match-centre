import { Types } from "mongoose";
import { AppError } from "../middleware/errorHandler";
import { Ball } from "../models/Ball";
import { Match, type IMatch, type InningsNumber } from "../models/Match";
import {
  Prediction,
  type IPrediction,
  type PredictionBucket,
  type PredictionPoints,
} from "../models/Prediction";
import { getLogger } from "../config/logger";
import { publishMatchEvent, type MatchEventEnvelope } from "./pubsub";
import { runsToBucket, scorePredictionBucket } from "./scoring";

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

function isDuplicateKeyError(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code: unknown }).code === 11000
  );
}

export class MongoosePredictionStore implements PredictionStore {
  async findMatch(matchId: string): Promise<IMatch | null> {
    return Match.findOne({ matchId }).lean<IMatch>();
  }

  async hasBallForOver(
    matchId: string,
    cycleId: number,
    innings: InningsNumber,
    over: number,
  ): Promise<boolean> {
    const existing = await Ball.exists({ matchId, cycleId, innings, over });
    return existing !== null;
  }

  async createPrediction(
    doc: Omit<IPrediction, "userId"> & { userId: string },
  ): Promise<SerializedPrediction> {
    if (!Types.ObjectId.isValid(doc.userId)) {
      throw new AppError(400, "Invalid user identifier", "INVALID_USER_ID");
    }
    const created = await Prediction.create({
      ...doc,
      userId: new Types.ObjectId(doc.userId),
    });
    return {
      id: created._id.toString(),
      matchId: created.matchId,
      cycleId: created.cycleId,
      userId: created.userId.toString(),
      innings: created.innings,
      over: created.over,
      bucket: created.bucket,
      status: created.status,
      points: created.points,
    };
  }

  async sumOverRuns(
    matchId: string,
    cycleId: number,
    innings: InningsNumber,
    over: number,
  ): Promise<number> {
    const rows = await Ball.aggregate<{ total: number }>([
      { $match: { matchId, cycleId, innings, over } },
      { $group: { _id: null, total: { $sum: "$totalRuns" } } },
    ]);
    return rows[0]?.total ?? 0;
  }

  async findPendingPredictions(
    matchId: string,
    cycleId: number,
    innings: InningsNumber,
    over: number,
  ): Promise<SerializedPrediction[]> {
    const docs = await Prediction.find({
      matchId,
      cycleId,
      innings,
      over,
      status: "pending",
    }).lean();

    return docs.map((doc) => ({
      id: String(doc._id),
      matchId: doc.matchId,
      cycleId: doc.cycleId,
      userId: doc.userId.toString(),
      innings: doc.innings,
      over: doc.over,
      bucket: doc.bucket,
      status: doc.status,
      points: doc.points,
    }));
  }

  async updatePredictionScore(id: string, points: PredictionPoints): Promise<void> {
    await Prediction.updateOne(
      { _id: new Types.ObjectId(id) },
      { $set: { status: "scored", points } },
    );
  }

  async aggregateLeaderboard(matchId: string, cycleId?: number): Promise<LeaderboardEntry[]> {
    const matchFilter: Record<string, unknown> = {
      matchId,
      status: "scored",
    };
    if (cycleId !== undefined) {
      matchFilter.cycleId = cycleId;
    }

    return Prediction.aggregate<LeaderboardEntry>([
      { $match: matchFilter },
      {
        $group: {
          _id: "$userId",
          points: { $sum: "$points" },
          exactHits: {
            $sum: {
              $cond: [{ $eq: ["$points", 10] }, 1, 0],
            },
          },
        },
      },
      {
        $lookup: {
          from: "users",
          localField: "_id",
          foreignField: "_id",
          as: "user",
        },
      },
      {
        $unwind: {
          path: "$user",
          preserveNullAndEmptyArrays: true,
        },
      },
      {
        $project: {
          _id: 0,
          userId: { $toString: "$_id" },
          name: { $ifNull: ["$user.name", "Unknown"] },
          points: 1,
          exactHits: 1,
        },
      },
      { $sort: { points: -1, exactHits: -1, name: 1 } },
    ]);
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

    // Server always stamps cycleId from the live match record.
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
