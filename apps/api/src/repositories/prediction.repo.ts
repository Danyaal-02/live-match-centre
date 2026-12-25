import { Types } from "mongoose";
import type { InningsNumber } from "../models/Match";
import { Prediction, type IPrediction, type PredictionPoints } from "../models/Prediction";
import type { LeaderboardEntry, SerializedPrediction } from "../types";
import { AppError } from "../utils/errors";

export class MongoosePredictionRepository {
  async create(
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

  async findPending(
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

  async updateScore(id: string, points: PredictionPoints): Promise<void> {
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

  async ensureIndexes(): Promise<void> {
    await Prediction.createIndexes();
  }
}

export const predictionRepository = new MongoosePredictionRepository();
